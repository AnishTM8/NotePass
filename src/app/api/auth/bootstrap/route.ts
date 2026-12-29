import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool } from "@/lib/db-app";
import { runMigrations } from "@/lib/migrate";
import {
  generateSessionToken,
  hashPassword,
  hashToken,
  setSessionCookie,
} from "@/lib/auth";
import { getClientIp, writeAuditLog } from "@/lib/audit";

const bootstrapSchema = z.object({
  email: z.string().email().max(255),
  displayName: z.string().min(2).max(120),
  password: z.string().min(10).max(200),
});

export async function POST(req: NextRequest) {
  try {
    await runMigrations();
    const body = bootstrapSchema.parse(await req.json());
    const email = body.email.trim().toLowerCase();
    const passwordHash = await hashPassword(body.password);

    const pool = getDbAppPool();
    const client = await pool.connect();

    let userId: string;
    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);
    const ip = getClientIp(req.headers);
    const ua = req.headers.get("user-agent") ?? null;

    try {
      await client.query("BEGIN");
      await client.query("LOCK TABLE app.users IN EXCLUSIVE MODE");

      const countRes = await client.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM app.users"
      );
      if (Number(countRes.rows[0]?.count ?? "0") > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "Bootstrap disabled: users already exist" },
          { status: 403 }
        );
      }

      const userRes = await client.query<{ id: string }>(
        `INSERT INTO app.users (email, display_name, role, password_hash, is_active, mfa_required)
         VALUES ($1, $2, 'admin', $3, TRUE, FALSE)
         RETURNING id`,
        [email, body.displayName.trim(), passwordHash]
      );
      userId = userRes.rows[0].id;

      await client.query(
        `INSERT INTO app.sessions (user_id, token_hash, mfa_verified, ip_address, user_agent, expires_at)
         VALUES ($1, $2, TRUE, $3::inet, $4, now() + interval '12 hours')`,
        [userId, tokenHash, ip, ua]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await writeAuditLog({
      userId,
      action: "auth.bootstrap",
      targetType: "user",
      targetId: userId,
      headers: req.headers,
      metadata: { email },
    });

    const response = NextResponse.json({
      user: {
        id: userId,
        email,
        displayName: body.displayName.trim(),
        role: "admin",
      },
    });
    setSessionCookie(response, rawToken, req.headers);
    return response;
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid bootstrap input", details: err.issues },
        { status: 400 }
      );
    }
    console.error("[notepass] bootstrap error:", err);
    return NextResponse.json(
      { error: "Failed to bootstrap admin user" },
      { status: 500 }
    );
  }
}
