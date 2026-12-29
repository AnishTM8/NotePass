import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { runMigrations } from "@/lib/migrate";
import {
  generateSessionToken,
  hashToken,
  setSessionCookie,
  UserRole,
  verifyPassword,
} from "@/lib/auth";
import { getClientIp, writeAuditLog } from "@/lib/audit";
import { checkRateLimit, clearRateLimit } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(200),
});

interface LoginUserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  password_hash: string | null;
  is_active: boolean;
  mfa_required: boolean;
  totp_enabled: boolean | null;
}

export async function POST(req: NextRequest) {
  try {
    await runMigrations();
    const body = loginSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const ip = getClientIp(req.headers) ?? "unknown";

    const ipLimit = checkRateLimit(`login:ip:${ip}`, 15, 15 * 60 * 1000);
    const emailLimit = checkRateLimit(
      `login:email:${email}`,
      10,
      15 * 60 * 1000
    );

    if (!ipLimit.allowed || !emailLimit.allowed) {
      const retryAfter = Math.max(
        ipLimit.retryAfterSeconds,
        emailLimit.retryAfterSeconds
      );
      return NextResponse.json(
        { error: "Too many login attempts. Please wait and try again." },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfter) },
        }
      );
    }

    const res = await queryApp<LoginUserRow>(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.role,
         u.password_hash,
         u.is_active,
         u.mfa_required,
         m.totp_enabled
       FROM app.users u
       LEFT JOIN app.user_mfa m ON m.user_id = u.id
       WHERE lower(u.email) = $1
       LIMIT 1`,
      [email]
    );

    const user = res.rows[0];
    if (!user || !user.is_active || !user.password_hash) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    const validPassword = await verifyPassword(
      body.password,
      user.password_hash
    );
    if (!validPassword) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    clearRateLimit(`login:email:${email}`);

    const totpEnabled = Boolean(user.totp_enabled);
    const needsMfa = totpEnabled || user.mfa_required;
    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);

    await queryApp(
      `INSERT INTO app.sessions (user_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4::inet, $5, now() + interval '12 hours')`,
      [
        user.id,
        tokenHash,
        !needsMfa,
        ip === "unknown" ? null : ip,
        req.headers.get("user-agent") ?? null,
      ]
    );

    await writeAuditLog({
      userId: user.id,
      action: "auth.login",
      targetType: "user",
      targetId: user.id,
      headers: req.headers,
      metadata: { mfaPending: needsMfa },
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        role: user.role,
      },
      mfaRequired: needsMfa,
      mfaSetupRequired: user.mfa_required && !totpEnabled,
      mfaVerified: !needsMfa,
    });
    setSessionCookie(response, rawToken, req.headers);
    return response;
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid login payload" },
        { status: 400 }
      );
    }
    console.error("[notepass] login error:", err);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
