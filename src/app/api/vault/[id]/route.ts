import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool } from "@/lib/db-app";
import {
  authErrorResponse,
  hasRequiredRole,
  requireAuth,
  UserRole,
} from "@/lib/auth";
import { encryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";

const updateCredentialSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  usernameHint: z.string().max(255).nullable().optional(),
  url: z.string().max(500).nullable().optional(),
  tags: z.array(z.string().max(60)).optional(),
  minRole: z.enum(["readonly", "tech", "admin"]).optional(),
  password: z.string().min(1).max(4000).optional(),
  otpSecret: z.string().max(500).nullable().optional(),
  notes: z.string().max(10_000).nullable().optional(),
});

interface MetaRow {
  id: string;
  scope: "company" | "personal";
  company_id: string | null;
  owner_user_id: string | null;
  min_role: UserRole;
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req.headers);
    const { id } = await context.params;
    const body = updateCredentialSchema.parse(await req.json());

    const pool = getDbAppPool();
    const existingRes = await pool.query<MetaRow>(
      `SELECT id, scope, company_id, owner_user_id, min_role
       FROM vault.metadata
       WHERE id = $1`,
      [id]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json(
        { error: "Credential not found" },
        { status: 404 }
      );
    }

    if (existing.scope === "personal") {
      if (existing.owner_user_id !== user.id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      if (!hasRequiredRole(user.role, "tech")) {
        return NextResponse.json(
          { error: "Forbidden: requires tech role or higher" },
          { status: 403 }
        );
      }
      if (!hasRequiredRole(user.role, existing.min_role)) {
        return NextResponse.json(
          { error: "Forbidden: insufficient role for this credential" },
          { status: 403 }
        );
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE vault.metadata
         SET title = COALESCE($1, title),
             username_hint = CASE WHEN $2::boolean THEN $3 ELSE username_hint END,
             url = CASE WHEN $4::boolean THEN $5 ELSE url END,
             tags = COALESCE($6, tags),
             min_role = CASE WHEN scope = 'company' AND $7::app.user_role IS NOT NULL THEN $7::app.user_role ELSE min_role END,
             updated_at = now()
         WHERE id = $8`,
        [
          body.title?.trim() ?? null,
          body.usernameHint !== undefined,
          body.usernameHint?.trim() || null,
          body.url !== undefined,
          body.url?.trim() || null,
          body.tags ?? null,
          body.minRole ?? null,
          id,
        ]
      );

      if (body.password !== undefined) {
        const encrypted = encryptSecret(
          JSON.stringify({
            password: body.password,
            otpSecret: body.otpSecret?.trim() || "",
            notes: body.notes?.trim() || "",
          })
        );
        await client.query(
          `UPDATE vault.secrets
           SET ciphertext = $1, iv = $2, auth_tag = $3, key_version = $4, updated_at = now()
           WHERE metadata_id = $5`,
          [
            encrypted.ciphertext,
            encrypted.iv,
            encrypted.authTag,
            encrypted.keyVersion,
            id,
          ]
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await writeAuditLog({
      userId: user.id,
      companyId: existing.company_id,
      action: "vault.update",
      targetType: "credential",
      targetId: id,
      headers: req.headers,
      metadata: {
        scope: existing.scope,
        secretUpdated: body.password !== undefined,
      },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid credential update", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
