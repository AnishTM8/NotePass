import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import {
  authErrorResponse,
  hasRequiredRole,
  requireAuth,
  UserRole,
} from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

const copySchema = z.object({
  field: z
    .enum(["password", "username", "otpSecret", "notes", "url"])
    .default("password"),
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
    }>(
      `SELECT id, scope, company_id, owner_user_id, title, min_role
       FROM vault.metadata
       WHERE id = $1`,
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

    await writeAuditLog({
      userId: user.id,
      companyId: row.company_id,
      action: "vault.copy",
      targetType: "credential",
      targetId: row.id,
      headers: req.headers,
      metadata: { scope: row.scope, title: row.title, field: body.field },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
