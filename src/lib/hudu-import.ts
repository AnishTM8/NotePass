import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { parse } from "csv-parse/sync";
import { getDbAppPool } from "./db-app";
import { encryptSecret } from "./vault-crypto";
import { syncDocEmbeddings } from "./doc-indexer";
import { toSlug } from "./slug";
import { writeAuditLog } from "./audit";

export type ConflictStrategy = "skip" | "create";

export interface ImportEntitySummary {
  total: number;
  toCreate: number;
  toSkip: number;
  created: number;
  skipped: number;
}

export interface HuduImportResult {
  mode: "dry-run" | "commit";
  conflictStrategy: ConflictStrategy;
  summary: {
    companies: ImportEntitySummary;
    assets: ImportEntitySummary;
    docs: ImportEntitySummary;
    passwords: ImportEntitySummary;
    attachments: ImportEntitySummary;
  };
  warnings: string[];
  errors: string[];
}

interface ParsedAttachment {
  companyKey: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function normalizeRow(row: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = k
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_");
    out[key] = v === null || v === undefined ? "" : String(v).trim();
  }
  return out;
}

function pick(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    if (row[k]) return row[k];
  }
  return "";
}

function parseTags(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;|]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function guessMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".pdf":
      return "application/pdf";
    case ".txt":
      return "text/plain";
    case ".csv":
      return "text/csv";
    case ".md":
      return "text/markdown";
    case ".json":
      return "application/json";
    default:
      return "application/octet-stream";
  }
}

function parseCsvBuffer(buf: Buffer): Record<string, string>[] {
  const records = parse(buf, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    trim: true,
    relax_column_count: true,
  }) as Record<string, unknown>[];
  return records.map(normalizeRow);
}

function initSummary(): ImportEntitySummary {
  return { total: 0, toCreate: 0, toSkip: 0, created: 0, skipped: 0 };
}

export async function runHuduImport(params: {
  mode: "dry-run" | "commit";
  conflictStrategy: ConflictStrategy;
  adminUserId: string;
  headers: Headers;
  zipBuffer?: Buffer;
  csvBuffers?: {
    companies?: Buffer;
    assets?: Buffer;
    docs?: Buffer;
    passwords?: Buffer;
  };
}): Promise<HuduImportResult> {
  const warnings: string[] = [];
  const errors: string[] = [];

  let companiesRows: Record<string, string>[] = [];
  let assetsRows: Record<string, string>[] = [];
  let docsRows: Record<string, string>[] = [];
  let passwordsRows: Record<string, string>[] = [];
  let attachmentEntries: ParsedAttachment[] = [];

  if (params.zipBuffer) {
    const zip = new AdmZip(params.zipBuffer);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const entryPath = entry.entryName.replace(/\\/g, "/");
      const lowerPath = entryPath.toLowerCase();
      const base = path.basename(lowerPath);

      if (lowerPath.startsWith("attachments/") || lowerPath.includes("/attachments/")) {
        const parts = entryPath.split("/").filter(Boolean);
        const attIdx = parts.findIndex((p) => p.toLowerCase() === "attachments");
        const companyKey =
          attIdx >= 0 && parts.length > attIdx + 2 ? parts[attIdx + 1] : "";
        const buf = entry.getData();
        if (buf.length > 0 && buf.length <= MAX_ATTACHMENT_BYTES) {
          attachmentEntries.push({
            companyKey,
            fileName: path.basename(entryPath),
            mimeType: guessMimeType(entryPath),
            buffer: buf,
          });
        } else {
          warnings.push(`Skipped attachment ${entryPath} (empty or >25MB)`);
        }
        continue;
      }

      if (!base.endsWith(".csv")) continue;
      const buf = entry.getData();
      if (base.includes("compan")) {
        companiesRows = companiesRows.concat(parseCsvBuffer(buf));
      } else if (base.includes("asset")) {
        assetsRows = assetsRows.concat(parseCsvBuffer(buf));
      } else if (base.includes("doc") || base.includes("article")) {
        docsRows = docsRows.concat(parseCsvBuffer(buf));
      } else if (base.includes("password") || base.includes("credential")) {
        passwordsRows = passwordsRows.concat(parseCsvBuffer(buf));
      }
    }
  }

  if (params.csvBuffers?.companies) {
    companiesRows = companiesRows.concat(
      parseCsvBuffer(params.csvBuffers.companies)
    );
  }
  if (params.csvBuffers?.assets) {
    assetsRows = assetsRows.concat(parseCsvBuffer(params.csvBuffers.assets));
  }
  if (params.csvBuffers?.docs) {
    docsRows = docsRows.concat(parseCsvBuffer(params.csvBuffers.docs));
  }
  if (params.csvBuffers?.passwords) {
    passwordsRows = passwordsRows.concat(
      parseCsvBuffer(params.csvBuffers.passwords)
    );
  }

  const summary = {
    companies: initSummary(),
    assets: initSummary(),
    docs: initSummary(),
    passwords: initSummary(),
    attachments: initSummary(),
  };

  summary.companies.total = companiesRows.length;
  summary.assets.total = assetsRows.length;
  summary.docs.total = docsRows.length;
  summary.passwords.total = passwordsRows.length;
  summary.attachments.total = attachmentEntries.length;

  const pool = getDbAppPool();
  const existingCompaniesRes = await pool.query<{
    id: string;
    name: string;
    slug: string;
  }>("SELECT id, name, slug FROM app.companies");

  // Map normalized name & slug -> company { id, slug }
  const companyMap = new Map<string, { id: string; slug: string }>();
  const usedSlugs = new Set<string>();
  for (const c of existingCompaniesRes.rows) {
    companyMap.set(c.name.trim().toLowerCase(), { id: c.id, slug: c.slug });
    companyMap.set(c.slug.trim().toLowerCase(), { id: c.id, slug: c.slug });
    usedSlugs.add(c.slug);
  }

  const existingDocsRes = await pool.query<{
    company_id: string;
    slug: string;
  }>("SELECT company_id, slug FROM docs_assets.docs");
  const existingDocSlugs = new Set<string>(
    existingDocsRes.rows.map((d) => `${d.company_id}:${d.slug}`)
  );

  // Track planned company keys for dry-run resolution
  const plannedCompanyKeys = new Set<string>(companyMap.keys());
  const docsToIndex: Array<{
    docId: string;
    companyId: string;
    title: string;
    contentMd: string;
  }> = [];

  function resolveUniqueSlug(baseSlug: string): string {
    let candidate = baseSlug || `item-${Date.now().toString(36)}`;
    let i = 2;
    while (usedSlugs.has(candidate)) {
      candidate = `${baseSlug}-${i++}`;
    }
    usedSlugs.add(candidate);
    return candidate;
  }

  function resolveUniqueDocSlug(companyId: string, baseSlug: string): string {
    let candidate = baseSlug || `doc-${Date.now().toString(36)}`;
    let i = 2;
    while (existingDocSlugs.has(`${companyId}:${candidate}`)) {
      candidate = `${baseSlug}-${i++}`;
    }
    existingDocSlugs.add(`${companyId}:${candidate}`);
    return candidate;
  }

  const client = await pool.connect();
  try {
    if (params.mode === "commit") {
      await client.query("BEGIN");
    }

    // 1. Companies
    for (let idx = 0; idx < companiesRows.length; idx++) {
      const row = companiesRows[idx];
      const name = pick(row, ["name", "company_name", "client", "organization"]);
      if (!name) {
        errors.push(`companies.csv row ${idx + 2}: missing company name`);
        continue;
      }
      const rawSlug = toSlug(pick(row, ["slug"]) || name);
      const notes = pick(row, ["notes", "description"]);

      const exists =
        plannedCompanyKeys.has(name.toLowerCase()) ||
        plannedCompanyKeys.has(rawSlug.toLowerCase());

      if (exists && params.conflictStrategy === "skip") {
        summary.companies.toSkip += 1;
        summary.companies.skipped += 1;
        continue;
      }

      summary.companies.toCreate += 1;
      plannedCompanyKeys.add(name.toLowerCase());
      plannedCompanyKeys.add(rawSlug.toLowerCase());

      if (params.mode === "commit") {
        const finalSlug = exists ? resolveUniqueSlug(rawSlug) : rawSlug;
        const finalName =
          exists && companyMap.has(name.toLowerCase())
            ? `${name} (${finalSlug})`
            : name;

        const res = await client.query<{ id: string; slug: string }>(
          `INSERT INTO app.companies (name, slug, notes, created_by)
           VALUES ($1, $2, $3, $4)
           RETURNING id, slug`,
          [finalName, finalSlug, notes || null, params.adminUserId]
        );
        const created = res.rows[0];
        companyMap.set(name.toLowerCase(), created);
        companyMap.set(rawSlug.toLowerCase(), created);
        companyMap.set(created.slug.toLowerCase(), created);
        summary.companies.created += 1;
      }
    }

    // Helper to resolve or auto-create company during commit if referenced by name
    async function ensureCompany(companyRef: string): Promise<{
      id: string;
      slug: string;
    } | null> {
      const key = companyRef.trim().toLowerCase();
      if (!key) return null;
      const existing = companyMap.get(key) ?? companyMap.get(toSlug(key));
      if (existing) return existing;

      if (params.mode === "dry-run") {
        return plannedCompanyKeys.has(key) || plannedCompanyKeys.has(toSlug(key))
          ? { id: "dry-run", slug: toSlug(key) }
          : null;
      }

      return null;
    }

    // 2. Assets
    for (let idx = 0; idx < assetsRows.length; idx++) {
      const row = assetsRows[idx];
      const companyRef = pick(row, ["company", "company_name", "organization", "client"]);
      const name = pick(row, ["name", "asset_name", "title"]);
      const assetType =
        pick(row, ["asset_type", "asset_layout_name", "type", "category"]) ||
        "asset";

      if (!companyRef || !name) {
        errors.push(`assets.csv row ${idx + 2}: missing company or asset name`);
        continue;
      }

      const company = await ensureCompany(companyRef);
      if (!company) {
        warnings.push(
          `assets.csv row ${idx + 2}: company "${companyRef}" not found — skipped`
        );
        summary.assets.toSkip += 1;
        summary.assets.skipped += 1;
        continue;
      }

      summary.assets.toCreate += 1;
      if (params.mode === "commit") {
        const hostname = pick(row, ["hostname", "host"]) || null;
        const ip = pick(row, ["ip_address", "ip", "primary_ip"]) || null;
        const vlan = pick(row, ["vlan"]) || null;
        const serial = pick(row, ["serial_number", "serial"]) || null;
        const location = pick(row, ["location"]) || null;
        const tags = parseTags(pick(row, ["tags"]));

        await client.query(
          `INSERT INTO docs_assets.assets
             (company_id, name, asset_type, hostname, ip_address, vlan, serial_number, location, tags, created_by)
           VALUES ($1, $2, $3, $4, $5::inet, $6, $7, $8, $9, $10)`,
          [
            company.id,
            name,
            assetType,
            hostname,
            ip,
            vlan,
            serial,
            location,
            tags,
            params.adminUserId,
          ]
        );
        summary.assets.created += 1;
      }
    }

    // 3. Docs
    for (let idx = 0; idx < docsRows.length; idx++) {
      const row = docsRows[idx];
      const companyRef = pick(row, ["company", "company_name", "organization", "client"]);
      const title = pick(row, ["title", "name"]);
      const contentMd =
        pick(row, ["content_md", "content", "body", "markdown"]) || "";

      if (!companyRef || !title) {
        errors.push(`docs.csv row ${idx + 2}: missing company or doc title`);
        continue;
      }

      const company = await ensureCompany(companyRef);
      if (!company) {
        warnings.push(
          `docs.csv row ${idx + 2}: company "${companyRef}" not found — skipped`
        );
        summary.docs.toSkip += 1;
        summary.docs.skipped += 1;
        continue;
      }

      const rawDocSlug = toSlug(pick(row, ["slug"]) || title) || `doc-${idx + 1}`;
      const docConflict =
        company.id !== "dry-run" &&
        existingDocSlugs.has(`${company.id}:${rawDocSlug}`);

      if (docConflict && params.conflictStrategy === "skip") {
        summary.docs.toSkip += 1;
        summary.docs.skipped += 1;
        continue;
      }

      summary.docs.toCreate += 1;
      if (params.mode === "commit") {
        const finalSlug = resolveUniqueDocSlug(company.id, rawDocSlug);
        const folderPath = pick(row, ["folder_path", "folder", "path"]) || "/";
        const tags = parseTags(pick(row, ["tags"]));

        const res = await client.query<{ id: string }>(
          `INSERT INTO docs_assets.docs
             (company_id, title, slug, folder_path, content_md, tags, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
           RETURNING id`,
          [
            company.id,
            title,
            finalSlug,
            folderPath,
            contentMd || title,
            tags,
            params.adminUserId,
          ]
        );
        docsToIndex.push({
          docId: res.rows[0].id,
          companyId: company.id,
          title,
          contentMd: contentMd || title,
        });
        summary.docs.created += 1;
      }
    }

    // 4. Passwords (AES-256-GCM encrypted, never exposed to AI)
    for (let idx = 0; idx < passwordsRows.length; idx++) {
      const row = passwordsRows[idx];
      const companyRef = pick(row, ["company", "company_name", "organization", "client"]);
      const title = pick(row, ["title", "name"]);
      const password = pick(row, ["password", "secret"]);

      if (!companyRef || !title || !password) {
        errors.push(
          `passwords.csv row ${idx + 2}: missing company, title, or password`
        );
        continue;
      }

      const company = await ensureCompany(companyRef);
      if (!company) {
        warnings.push(
          `passwords.csv row ${idx + 2}: company "${companyRef}" not found — skipped`
        );
        summary.passwords.toSkip += 1;
        summary.passwords.skipped += 1;
        continue;
      }

      summary.passwords.toCreate += 1;
      if (params.mode === "commit") {
        const usernameHint = pick(row, ["username_hint", "username", "login"]) || null;
        const url = pick(row, ["url", "login_url"]) || null;
        const otpSecret = pick(row, ["otp_secret", "otp", "totp", "otp_code"]) || "";
        const notes = pick(row, ["notes", "description"]) || "";
        const tags = parseTags(pick(row, ["tags"]));
        const rawRole = pick(row, ["min_role"]).toLowerCase();
        const minRole =
          rawRole === "admin" || rawRole === "readonly" ? rawRole : "tech";

        const encrypted = encryptSecret(
          JSON.stringify({ password, otpSecret, notes })
        );

        const metaRes = await client.query<{ id: string }>(
          `INSERT INTO vault.metadata
             (scope, company_id, title, username_hint, url, tags, min_role, has_otp, created_by)
           VALUES ('company', $1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            company.id,
            title,
            usernameHint,
            url,
            tags,
            minRole,
            Boolean(otpSecret),
            params.adminUserId,
          ]
        );

        await client.query(
          `INSERT INTO vault.secrets (metadata_id, ciphertext, iv, auth_tag, key_version)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            metaRes.rows[0].id,
            encrypted.ciphertext,
            encrypted.iv,
            encrypted.authTag,
            encrypted.keyVersion,
          ]
        );
        summary.passwords.created += 1;
      }
    }

    // 5. Attachments from ZIP
    const uploadsDir = process.env.UPLOADS_DIR || "/data/uploads";
    for (const att of attachmentEntries) {
      const company = await ensureCompany(att.companyKey);
      if (!company) {
        warnings.push(
          `Attachment "${att.fileName}": no matching company for folder "${att.companyKey}" — skipped`
        );
        summary.attachments.toSkip += 1;
        summary.attachments.skipped += 1;
        continue;
      }

      summary.attachments.toCreate += 1;
      if (params.mode === "commit") {
        const safeName =
          att.fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) ||
          "file";
        const relativePath = path.join(company.id, `${randomUUID()}-${safeName}`);
        const fullPath = path.join(uploadsDir, relativePath);
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, att.buffer);

        await client.query(
          `INSERT INTO docs_assets.attachments
             (company_id, file_name, mime_type, size_bytes, storage_path, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            company.id,
            att.fileName.slice(0, 255),
            att.mimeType,
            att.buffer.length,
            relativePath,
            params.adminUserId,
          ]
        );
        summary.attachments.created += 1;
      }
    }

    if (params.mode === "commit") {
      await client.query("COMMIT");
    }
  } catch (err) {
    if (params.mode === "commit") {
      await client.query("ROLLBACK");
    }
    throw err;
  } finally {
    client.release();
  }

  if (params.mode === "commit") {
    for (const d of docsToIndex) {
      await syncDocEmbeddings({
        docId: d.docId,
        companyId: d.companyId,
        title: d.title,
        contentMd: d.contentMd,
        isArchived: false,
      });
    }

    await writeAuditLog({
      userId: params.adminUserId,
      action: "import.hudu",
      targetType: "company",
      targetId: params.adminUserId,
      headers: params.headers,
      metadata: {
        conflictStrategy: params.conflictStrategy,
        summary,
      },
    });
  }

  return {
    mode: params.mode,
    conflictStrategy: params.conflictStrategy,
    summary,
    warnings,
    errors,
  };
}
