import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool, queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { encryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createPersonalCredentialSchema = z.object({
  title: z.string().min(1).max(200),
  usernameHint: z.string().max(255).optional().nullable(),
  url: z.string().max(500).optional().nullable(),
  tags: z.array(z.string().max(60)).optional().default([]),
  password: z.string().min(1).max(4000),
  otpSecret: z.string().max(500).optional().nullable(),
  notes: z.string().max(10_000).optional().nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers);

    const res = await queryApp(
      `SELECT id, scope, owner_user_id, title, username_hint, url, tags, has_otp, created_at, updated_at
       FROM vault.metadata
       WHERE scope = 'personal' AND owner_user_id = $1 AND is_archived = FALSE
       ORDER BY title ASC`,
      [user.id]
    );

    return NextResponse.json({ credentials: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers);
    const body = createPersonalCredentialSchema.parse(await req.json());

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
           (scope, owner_user_id, title, username_hint, url, tags, min_role, has_otp, created_by)
         VALUES ('personal', $1, $2, $3, $4, $5, 'readonly', $6, $1)
         RETURNING id, scope, owner_user_id, title, username_hint, url, tags, has_otp, created_at, updated_at`,
        [
          user.id,
          body.title.trim(),
          body.usernameHint?.trim() || null,
          body.url?.trim() || null,
          body.tags,
          hasOtp,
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
      action: "vault.create",
      targetType: "credential",
      targetId: String(credential.id),
      headers: req.headers,
      metadata: { scope: "personal", title: body.title.trim() },
    });

    return NextResponse.json({ credential }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid personal credential payload", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
