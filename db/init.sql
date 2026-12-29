-- Extensions
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Separate schemas to enforce strict security boundaries
CREATE SCHEMA IF NOT EXISTS app;
CREATE SCHEMA IF NOT EXISTS docs_assets;
CREATE SCHEMA IF NOT EXISTS vault;

-- ============================================================================
-- 1. APP SCHEMA (Invite-Only Users, Multi-Company, Audit Logs)
-- ============================================================================
CREATE TYPE app.user_role AS ENUM ('admin', 'tech', 'readonly');

-- Invite-only allow-list (NO public sign-up)
CREATE TABLE app.users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           TEXT UNIQUE NOT NULL,
    display_name    TEXT NOT NULL,
    role            app.user_role NOT NULL DEFAULT 'readonly',
    password_hash   TEXT,                  -- Nullable if using Cloudflare Access SSO exclusively
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    invited_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Multi-company separation (e.g. "ABC Corp")
CREATE TABLE app.companies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT UNIQUE NOT NULL,
    slug            TEXT UNIQUE NOT NULL,
    notes           TEXT,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at     TIMESTAMPTZ,
    created_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_companies_name_trgm ON app.companies USING GIN(name gin_trgm_ops);

-- Immutable audit trail for vault access, edits, archiving, and deletions
CREATE TABLE app.audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    user_id         UUID REFERENCES app.users(id) ON DELETE SET NULL,
    company_id      UUID REFERENCES app.companies(id) ON DELETE SET NULL,
    action          TEXT NOT NULL,         -- e.g. 'vault.reveal', 'vault.copy', 'doc.archive', 'file.upload'
    target_type     TEXT NOT NULL,         -- 'company', 'credential', 'asset', 'doc', 'attachment', 'user'
    target_id       UUID NOT NULL,
    ip_address      INET,
    user_agent      TEXT,
    metadata        JSONB DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_target ON app.audit_logs(target_type, target_id);
CREATE INDEX idx_audit_logs_created_at ON app.audit_logs(created_at DESC);

-- ============================================================================
-- 2. DOCS, ASSETS & ATTACHMENTS SCHEMA (RAG-Eligible)
-- ============================================================================
CREATE TABLE docs_assets.assets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      UUID NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    asset_type      TEXT NOT NULL,         -- e.g. 'firewall', 'switch', 'server', 'workstation'
    hostname        TEXT,
    ip_address      INET,
    vlan            TEXT,
    serial_number   TEXT,
    location        TEXT,
    tags            TEXT[] DEFAULT '{}',
    custom_fields   JSONB DEFAULT '{}'::jsonb,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at     TIMESTAMPTZ,
    created_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_assets_company ON docs_assets.assets(company_id) WHERE is_archived = FALSE;
CREATE INDEX idx_assets_tags ON docs_assets.assets USING GIN(tags);
CREATE INDEX idx_assets_name_trgm ON docs_assets.assets USING GIN(name gin_trgm_ops);

CREATE TABLE docs_assets.docs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      UUID NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    slug            TEXT NOT NULL,
    folder_path     TEXT NOT NULL DEFAULT '/',
    content_md      TEXT NOT NULL,
    tags            TEXT[] DEFAULT '{}',
    asset_id        UUID REFERENCES docs_assets.assets(id) ON DELETE SET NULL,
    -- Keyword-first search vector (word-order independent)
    search_vector   TSVECTOR GENERATED ALWAYS AS (
                        setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                        setweight(to_tsvector('english', coalesce(content_md, '')), 'B')
                    ) STORED,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at     TIMESTAMPTZ,
    created_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    updated_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (company_id, slug)
);

CREATE INDEX idx_docs_company ON docs_assets.docs(company_id) WHERE is_archived = FALSE;
CREATE INDEX idx_docs_search_vector ON docs_assets.docs USING GIN(search_vector);
CREATE INDEX idx_docs_title_trgm ON docs_assets.docs USING GIN(title gin_trgm_ops);
CREATE INDEX idx_docs_tags ON docs_assets.docs USING GIN(tags);

-- File attachments (photos, PDFs, diagrams stored on Docker volume, metadata in Postgres)
CREATE TABLE docs_assets.attachments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      UUID NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
    doc_id          UUID REFERENCES docs_assets.docs(id) ON DELETE CASCADE,
    asset_id        UUID REFERENCES docs_assets.assets(id) ON DELETE CASCADE,
    file_name       TEXT NOT NULL,
    mime_type       TEXT NOT NULL,         -- e.g. 'image/png', 'application/pdf'
    size_bytes      BIGINT NOT NULL,
    storage_path    TEXT NOT NULL,         -- Relative path inside /data/uploads volume
    uploaded_by     UUID REFERENCES app.users(id) ON DELETE SET NULL,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_attachments_doc ON docs_assets.attachments(doc_id);
CREATE INDEX idx_attachments_asset ON docs_assets.attachments(asset_id);

-- Chunked documents + embeddings (768 dimensions for nomic-embed-text)
CREATE TABLE docs_assets.doc_chunks (
    id              BIGSERIAL PRIMARY KEY,
    company_id      UUID NOT NULL REFERENCES app.companies(id) ON DELETE CASCADE,
    doc_id          UUID NOT NULL REFERENCES docs_assets.docs(id) ON DELETE CASCADE,
    chunk_index     INTEGER NOT NULL,
    content         TEXT NOT NULL,
    embedding       vector(768) NOT NULL,
    token_count     INTEGER,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (doc_id, chunk_index)
);

CREATE INDEX idx_doc_chunks_company ON docs_assets.doc_chunks(company_id);
CREATE INDEX idx_doc_chunks_embedding ON docs_assets.doc_chunks
    USING hnsw (embedding vector_cosine_ops);

-- ============================================================================
-- 3. VAULT SCHEMA (Company Vault vs. Personal User Vault + Encrypted Secrets)
-- ============================================================================
CREATE TYPE vault.vault_scope AS ENUM ('company', 'personal');

-- Safe metadata (personal items are strictly hidden from the AI view below)
CREATE TABLE vault.metadata (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope           vault.vault_scope NOT NULL DEFAULT 'company',
    company_id      UUID REFERENCES app.companies(id) ON DELETE CASCADE,
    owner_user_id   UUID REFERENCES app.users(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,         -- e.g. 'Microsoft 365 Global Admin'
    username_hint   TEXT,                  -- e.g. 'admin@abccorp.com' (non-secret)
    url             TEXT,
    asset_id        UUID REFERENCES docs_assets.assets(id) ON DELETE SET NULL,
    doc_id          UUID REFERENCES docs_assets.docs(id) ON DELETE SET NULL,
    tags            TEXT[] DEFAULT '{}',
    min_role        app.user_role NOT NULL DEFAULT 'tech',
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    archived_at     TIMESTAMPTZ,
    created_by      UUID REFERENCES app.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Enforce: company vault requires company_id; personal vault requires owner_user_id
    CONSTRAINT chk_vault_scope CHECK (
        (scope = 'company' AND company_id IS NOT NULL) OR
        (scope = 'personal' AND owner_user_id IS NOT NULL)
    )
);

CREATE INDEX idx_vault_metadata_company ON vault.metadata(company_id)
    WHERE scope = 'company' AND is_archived = FALSE;
CREATE INDEX idx_vault_metadata_owner ON vault.metadata(owner_user_id)
    WHERE scope = 'personal' AND is_archived = FALSE;
CREATE INDEX idx_vault_metadata_title_trgm ON vault.metadata USING GIN(title gin_trgm_ops);

-- Encrypted secrets (AES-256-GCM). AI role has ZERO access to this table.
CREATE TABLE vault.secrets (
    metadata_id     UUID PRIMARY KEY REFERENCES vault.metadata(id) ON DELETE CASCADE,
    ciphertext      BYTEA NOT NULL,        -- AES-256-GCM encrypted payload (password/OTP/notes)
    iv              BYTEA NOT NULL,        -- 12-byte (96-bit) random nonce/IV
    auth_tag        BYTEA NOT NULL,        -- 16-byte (128-bit) GCM authentication tag
    key_version     INTEGER NOT NULL DEFAULT 1,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 4. SAFE AI VIEW (Company-Only, Non-Archived, Zero Personal Items)
-- ============================================================================
CREATE VIEW vault.ai_company_metadata AS
SELECT
    id,
    company_id,
    title,
    username_hint,
    url,
    asset_id,
    doc_id,
    tags,
    min_role
FROM vault.metadata
WHERE scope = 'company' AND is_archived = FALSE;

-- ============================================================================
-- 5. LEAST-PRIVILEGE AI ROLE (Enforces Air-Gap at DB Level)
-- ============================================================================
CREATE ROLE notepass_ai_reader WITH LOGIN PASSWORD 'CHANGE_ME_AI_READER_PASSWORD';

GRANT USAGE ON SCHEMA docs_assets TO notepass_ai_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA docs_assets TO notepass_ai_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA docs_assets
    GRANT SELECT ON TABLES TO notepass_ai_reader;

-- Allow AI to resolve company names only (no access to app.users or app.audit_logs)
GRANT USAGE ON SCHEMA app TO notepass_ai_reader;
GRANT SELECT ON app.companies TO notepass_ai_reader;

-- Allow AI ONLY the safe company metadata view (zero access to vault.secrets or personal vaults)
GRANT USAGE ON SCHEMA vault TO notepass_ai_reader;
GRANT SELECT ON vault.ai_company_metadata TO notepass_ai_reader;

REVOKE ALL ON vault.secrets FROM notepass_ai_reader;
REVOKE ALL ON vault.metadata FROM notepass_ai_reader;
REVOKE ALL ON app.users FROM notepass_ai_reader;
REVOKE ALL ON app.audit_logs FROM notepass_ai_reader;
