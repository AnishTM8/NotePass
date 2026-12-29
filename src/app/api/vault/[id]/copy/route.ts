import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import {
  authErrorResponse,
  hasRequiredRole,
  requireAuth,
  UserRole,
} from "@/lib/auth";
import { decryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";

const copySchema = z.object({
  field: z
    .enum(["password", "username", "otpSecret", "notes", "url"])
    .default("password"),
  returnValue: z.boolean().optional().default(false),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req.headers);
    const { id } = await context.params;
    const body = copySchema.parse(await req.json().catch(() => ({})));

    const res = await queryApp<{
      id: string;
      scope: "company" | "personal";
      company_id: string | null;
      owner_user_id: string | null;
      title: string;
      min_role: UserRole;
      ciphertext: Buffer;
      iv: Buffer;
      auth_tag: Buffer;
    }>(
      `SELECT m.id, m.scope, m.company_id, m.owner_user_id, m.title, m.min_role,
              s.ciphertext, s.iv, s.auth_tag
       FROM vault.metadata m
       LEFT JOIN vault.secrets s ON s.metadata_id = m.id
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
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let value: string | undefined;
    if (
      body.returnValue &&
      (body.field === "password" ||
        body.field === "otpSecret" ||
        body.field === "notes") &&
      row.ciphertext
    ) {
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
      value =
        body.field === "password"
          ? (parsed.password ?? "")
          : body.field === "otpSecret"
            ? (parsed.otpSecret ?? "")
            : (parsed.notes ?? "");
    }

    await writeAuditLog({
      userId: user.id,
      companyId: row.company_id,
      action: "vault.copy",
      targetType: "credential",
      targetId: row.id,
      headers: req.headers,
      metadata: { scope: row.scope, title: row.title, field: body.field },
    });

    return NextResponse.json(
      value !== undefined ? { ok: true, value } : { ok: true }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
