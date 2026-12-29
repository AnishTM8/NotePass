import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool, queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { encryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";
import { resolveCompanyBySlug } from "@/lib/slug";

export const dynamic = "force-dynamic";

const createCompanyCredentialSchema = z.object({
  title: z.string().min(1).max(200),
  usernameHint: z.string().max(255).optional().nullable(),
  url: z.string().max(500).optional().nullable(),
  assetId: z.string().uuid().optional().nullable(),
  docId: z.string().uuid().optional().nullable(),
  tags: z.array(z.string().max(60)).optional().default([]),
  minRole: z.enum(["readonly", "tech", "admin"]).optional().default("tech"),
  password: z.string().min(1).max(4000),
  otpSecret: z.string().max(500).optional().nullable(),
  notes: z.string().max(10_000).optional().nullable(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    await requireAuth(req.headers);
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const res = await queryApp(
      `SELECT id, scope, company_id, title, username_hint, url, asset_id, doc_id, tags, min_role, has_otp, created_at, updated_at
       FROM vault.metadata
       WHERE company_id = $1 AND scope = 'company' AND is_archived = FALSE
       ORDER BY title ASC`,
      [company.id]
    );

    return NextResponse.json({ credentials: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const body = createCompanyCredentialSchema.parse(await req.json());
    const encrypted = encryptSecret(
      JSON.stringify({
        password: body.password,
        otpSecret: body.otpSecret?.trim() || "",
        notes: body.notes?.trim() || "",
      })
    );

    const pool = getDbAppPool();
    const client = await pool.connect();
    let credential: Record<string, unknown>;

    try {
      await client.query("BEGIN");
      const hasOtp = Boolean(body.otpSecret?.trim());
      const metaRes = await client.query<{ id: string }>(
        `INSERT INTO vault.metadata
           (scope, company_id, title, username_hint, url, asset_id, doc_id, tags, min_role, has_otp, created_by)
         VALUES ('company', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, scope, company_id, title, username_hint, url, asset_id, doc_id, tags, min_role, has_otp, created_at, updated_at`,
        [
          company.id,
          body.title.trim(),
          body.usernameHint?.trim() || null,
          body.url?.trim() || null,
          body.assetId ?? null,
          body.docId ?? null,
          body.tags,
          body.minRole,
          hasOtp,
          user.id,
        ]
      );

      credential = metaRes.rows[0];
      await client.query(
        `INSERT INTO vault.secrets (metadata_id, ciphertext, iv, auth_tag, key_version)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          credential.id,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
        ]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "vault.create",
      targetType: "credential",
      targetId: String(credential.id),
      headers: req.headers,
      metadata: { scope: "company", title: body.title.trim() },
    });

    return NextResponse.json({ credential }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid credential payload", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
