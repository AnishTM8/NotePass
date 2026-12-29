-- Milestone 2: Invite-only password auth, sessions, and free TOTP 2FA + recovery codes
-- Idempotent migration: safe to run on existing Milestone 1 Postgres volumes without wiping pgdata.

CREATE TABLE IF NOT EXISTS app.schema_migrations (
    version     TEXT PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Add mfa_required flag to invite-only users
ALTER TABLE app.users
    ADD COLUMN IF NOT EXISTS mfa_required BOOLEAN NOT NULL DEFAULT FALSE;

-- Per-user TOTP 2FA configuration (secret encrypted with AES-256-GCM using VAULT_MASTER_KEY)
CREATE TABLE IF NOT EXISTS app.user_mfa (
    user_id             UUID PRIMARY KEY REFERENCES app.users(id) ON DELETE CASCADE,
    secret_ciphertext   BYTEA NOT NULL,
    secret_iv           BYTEA NOT NULL,
    secret_auth_tag     BYTEA NOT NULL,
    key_version         INTEGER NOT NULL DEFAULT 1,
    totp_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
    last_used_step      BIGINT,
    verified_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Single-use hashed MFA recovery codes
CREATE TABLE IF NOT EXISTS app.mfa_recovery_codes (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
    code_hash   TEXT NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_codes_user
    ON app.mfa_recovery_codes(user_id)
    WHERE used_at IS NULL;

-- Server-side cookie sessions (HttpOnly, SameSite=Lax, Secure on HTTPS)
CREATE TABLE IF NOT EXISTS app.sessions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
    token_hash    TEXT UNIQUE NOT NULL,
    mfa_verified  BOOLEAN NOT NULL DEFAULT FALSE,
    ip_address    INET,
    user_agent    TEXT,
    expires_at    TIMESTAMPTZ NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON app.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON app.sessions(expires_at);

-- Enforce strict AI air-gap: notepass_ai_reader has ZERO access to auth/MFA/session tables
REVOKE ALL ON app.schema_migrations FROM notepass_ai_reader;
REVOKE ALL ON app.user_mfa FROM notepass_ai_reader;
REVOKE ALL ON app.mfa_recovery_codes FROM notepass_ai_reader;
REVOKE ALL ON app.sessions FROM notepass_ai_reader;
