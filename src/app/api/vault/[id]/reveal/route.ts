import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import {
  authErrorResponse,
  hasRequiredRole,
  requireAuth,
  UserRole,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";

interface SecretRow {
  id: string;
  scope: "company" | "personal";
  company_id: string | null;
  owner_user_id: string | null;
  title: string;
  min_role: UserRole;
  ciphertext: Buffer;
  iv: Buffer;
  auth_tag: Buffer;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req.headers);
    const { id } = await context.params;

    const res = await queryApp<SecretRow>(
      `SELECT
         m.id,
         m.scope,
         m.company_id,
         m.owner_user_id,
         m.title,
         m.min_role,
         s.ciphertext,
         s.iv,
         s.auth_tag
       FROM vault.metadata m
       INNER JOIN vault.secrets s ON s.metadata_id = m.id
       WHERE m.id = $1`,
      [id]
    );

    const row = res.rows[0];
    if (!row) {
      return NextResponse.json(
        { error: "Credential not found" },
        { status: 404 }
      );
    }

    if (row.scope === "personal") {
      if (row.owner_user_id !== user.id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else if (!hasRequiredRole(user.role, row.min_role)) {
      return NextResponse.json(
        { error: `Forbidden: requires ${row.min_role} role or higher` },
        { status: 403 }
      );
    }

    const plaintext = decryptSecret({
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.auth_tag,
    });

    let parsed: { password?: string; otpSecret?: string; notes?: string };
    try {
      parsed = JSON.parse(plaintext);
    } catch {
      parsed = { password: plaintext, otpSecret: "", notes: "" };
    }

    await writeAuditLog({
      userId: user.id,
      companyId: row.company_id,
      action: "vault.reveal",
      targetType: "credential",
      targetId: row.id,
      headers: req.headers,
      metadata: { scope: row.scope, title: row.title },
    });

    return NextResponse.json({
      password: parsed.password ?? "",
      otpSecret: parsed.otpSecret ?? "",
      notes: parsed.notes ?? "",
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
