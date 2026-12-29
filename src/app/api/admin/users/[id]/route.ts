import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, hashPassword, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

const updateUserSchema = z.object({
  displayName: z.string().min(2).max(120).optional(),
  role: z.enum(["admin", "tech", "readonly"]).optional(),
  isActive: z.boolean().optional(),
  mfaRequired: z.boolean().optional(),
  password: z.string().min(10).max(200).optional(),
  resetMfa: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAuth(req.headers, { minRole: "admin" });
    const { id } = await context.params;
    const body = updateUserSchema.parse(await req.json());

    if (id === admin.id && body.isActive === false) {
      return NextResponse.json(
        { error: "You cannot deactivate your own admin account" },
        { status: 400 }
      );
    }

    if (body.isActive === false || (body.role !== undefined && body.role !== "admin")) {
      const targetRes = await queryApp<{ role: string; is_active: boolean }>(
        "SELECT role, is_active FROM app.users WHERE id = $1",
        [id]
      );
      const target = targetRes.rows[0];
      if (!target) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
      if (target.role === "admin" && target.is_active) {
        const otherAdmins = await queryApp<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM app.users WHERE role = 'admin' AND is_active = TRUE AND id <> $1",
          [id]
        );
        if (Number(otherAdmins.rows[0]?.count ?? "0") === 0) {
          return NextResponse.json(
            { error: "Cannot deactivate or demote the last active admin account" },
            { status: 400 }
          );
        }
      }
    }

    const updates: string[] = [];
    const values: unknown[] = [];

    if (body.displayName !== undefined) {
      values.push(body.displayName.trim());
      updates.push(`display_name = $${values.length}`);
    }
    if (body.role !== undefined) {
      values.push(body.role);
      updates.push(`role = $${values.length}`);
    }
    if (body.isActive !== undefined) {
      values.push(body.isActive);
      updates.push(`is_active = $${values.length}`);
    }
    if (body.mfaRequired !== undefined) {
      values.push(body.mfaRequired);
      updates.push(`mfa_required = $${values.length}`);
    }
    if (body.password !== undefined) {
      values.push(await hashPassword(body.password));
      updates.push(`password_hash = $${values.length}`);
    }

    if (updates.length > 0) {
      updates.push("updated_at = now()");
      values.push(id);
      const res = await queryApp(
        `UPDATE app.users
         SET ${updates.join(", ")}
         WHERE id = $${values.length}
         RETURNING id, email, display_name, role, is_active, mfa_required`,
        values
      );

      if (res.rows.length === 0) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
    }

    if (body.isActive === false) {
      await queryApp("DELETE FROM app.sessions WHERE user_id = $1", [id]);
    }

    if (body.resetMfa) {
      await queryApp("DELETE FROM app.user_mfa WHERE user_id = $1", [id]);
      await queryApp("DELETE FROM app.mfa_recovery_codes WHERE user_id = $1", [
        id,
      ]);
      await queryApp("DELETE FROM app.sessions WHERE user_id = $1", [id]);
    }

    await writeAuditLog({
      userId: admin.id,
      action:
        body.isActive === false
          ? "user.deactivate"
          : body.resetMfa
            ? "user.reset_mfa"
            : "user.update",
      targetType: "user",
      targetId: id,
      headers: req.headers,
      metadata: {
        role: body.role,
        isActive: body.isActive,
        mfaRequired: body.mfaRequired,
        passwordReset: Boolean(body.password),
        resetMfa: Boolean(body.resetMfa),
      },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid update payload", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
