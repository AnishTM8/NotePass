import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool } from "@/lib/db-app";
import {
  authErrorResponse,
  hasRequiredRole,
  requireAuth,
  UserRole,
} from "@/lib/auth";
import { decryptSecret, encryptSecret } from "@/lib/vault-crypto";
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
  ciphertext: Buffer | null;
  iv: Buffer | null;
  auth_tag: Buffer | null;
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
      `SELECT m.id, m.scope, m.company_id, m.owner_user_id, m.min_role,
              s.ciphertext, s.iv, s.auth_tag
       FROM vault.metadata m
       LEFT JOIN vault.secrets s ON s.metadata_id = m.id
       WHERE m.id = $1`,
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

    const secretChanged =
      body.password !== undefined ||
      body.otpSecret !== undefined ||
      body.notes !== undefined;

    let mergedOtp: string | undefined;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      if (secretChanged) {
        let currentSecret: {
          password?: string;
          otpSecret?: string;
          notes?: string;
        } = {};
        if (existing.ciphertext && existing.iv && existing.auth_tag) {
          const raw = decryptSecret({
            ciphertext: existing.ciphertext,
            iv: existing.iv,
            authTag: existing.auth_tag,
          });
          try {
            currentSecret = JSON.parse(raw);
          } catch {
            currentSecret = { password: raw };
          }
        }

        const nextPassword =
          body.password !== undefined
            ? body.password
            : (currentSecret.password ?? "");
        const nextOtp =
          body.otpSecret !== undefined
            ? (body.otpSecret?.trim() || "")
            : (currentSecret.otpSecret ?? "");
        const nextNotes =
          body.notes !== undefined
            ? (body.notes?.trim() || "")
            : (currentSecret.notes ?? "");

        mergedOtp = nextOtp;

        const encrypted = encryptSecret(
          JSON.stringify({
            password: nextPassword,
            otpSecret: nextOtp,
            notes: nextNotes,
          })
        );

        await client.query(
          `INSERT INTO vault.secrets (metadata_id, ciphertext, iv, auth_tag, key_version, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (metadata_id) DO UPDATE SET
             ciphertext = EXCLUDED.ciphertext,
             iv = EXCLUDED.iv,
             auth_tag = EXCLUDED.auth_tag,
             key_version = EXCLUDED.key_version,
             updated_at = now()`,
          [
            id,
            encrypted.ciphertext,
            encrypted.iv,
            encrypted.authTag,
            encrypted.keyVersion,
          ]
        );
      }

      await client.query(
        `UPDATE vault.metadata
         SET title = COALESCE($1, title),
             username_hint = CASE WHEN $2::boolean THEN $3 ELSE username_hint END,
             url = CASE WHEN $4::boolean THEN $5 ELSE url END,
             tags = COALESCE($6, tags),
             min_role = CASE WHEN scope = 'company' AND $7::app.user_role IS NOT NULL THEN $7::app.user_role ELSE min_role END,
             has_otp = CASE WHEN $8::boolean THEN $9 ELSE has_otp END,
             updated_at = now()
         WHERE id = $10`,
        [
          body.title?.trim() ?? null,
          body.usernameHint !== undefined,
          body.usernameHint?.trim() || null,
          body.url !== undefined,
          body.url?.trim() || null,
          body.tags ?? null,
          body.minRole ?? null,
          mergedOtp !== undefined,
          Boolean(mergedOtp),
          id,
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
      companyId: existing.company_id,
      action: "vault.update",
      targetType: "credential",
      targetId: id,
      headers: req.headers,
      metadata: {
        scope: existing.scope,
        secretUpdated: secretChanged,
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
