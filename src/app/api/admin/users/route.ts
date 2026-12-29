import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, hashPassword, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  email: z.string().email().max(255),
  displayName: z.string().min(2).max(120),
  role: z.enum(["admin", "tech", "readonly"]),
  password: z.string().min(10).max(200),
  mfaRequired: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req.headers, { minRole: "admin" });

    const res = await queryApp(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.role,
         u.is_active,
         u.mfa_required,
         u.created_at,
         u.updated_at,
         COALESCE(m.totp_enabled, FALSE) AS totp_enabled,
         m.verified_at AS mfa_verified_at
       FROM app.users u
       LEFT JOIN app.user_mfa m ON m.user_id = u.id
       ORDER BY u.created_at ASC`
    );

    return NextResponse.json({ users: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAuth(req.headers, { minRole: "admin" });
    const body = createUserSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const passwordHash = await hashPassword(body.password);

    const res = await queryApp<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      is_active: boolean;
      mfa_required: boolean;
      created_at: string;
    }>(
      `INSERT INTO app.users
         (email, display_name, role, password_hash, is_active, mfa_required, invited_by)
       VALUES ($1, $2, $3, $4, TRUE, $5, $6)
       RETURNING id, email, display_name, role, is_active, mfa_required, created_at`,
      [
        email,
        body.displayName.trim(),
        body.role,
        passwordHash,
        body.mfaRequired,
        admin.id,
      ]
    );

    const created = res.rows[0];
    await writeAuditLog({
      userId: admin.id,
      action: "user.invite",
      targetType: "user",
      targetId: created.id,
      headers: req.headers,
      metadata: {
        email: created.email,
        role: created.role,
        mfaRequired: created.mfa_required,
      },
    });

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid user data", details: err.issues },
        { status: 400 }
      );
    }
    const pgErr = err as { code?: string };
    if (pgErr.code === "23505") {
      return NextResponse.json(
        { error: "A user with that email already exists" },
        { status: 409 }
      );
    }
    return authErrorResponse(err);
  }
}
