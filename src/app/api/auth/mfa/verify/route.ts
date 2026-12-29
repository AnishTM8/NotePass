import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { verifySync } from "otplib";
import { z } from "zod";
import { getDbAppPool } from "@/lib/db-app";
import { authErrorResponse, hashToken, requireAuth } from "@/lib/auth";
import { decryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";
import { checkRateLimit, clearRateLimit } from "@/lib/rate-limit";

const verifySchema = z.object({
  code: z.string().min(6).max(32),
});

interface MfaRow {
  secret_ciphertext: Buffer;
  secret_iv: Buffer;
  secret_auth_tag: Buffer;
  totp_enabled: boolean;
  last_used_step: string | null;
}

function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(5).toString("hex").toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers, { allowPendingMfa: true });
    const limit = checkRateLimit(`mfa:${user.id}`, 10, 10 * 60 * 1000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many MFA attempts. Please wait and try again." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      );
    }

    const body = verifySchema.parse(await req.json());
    const normalized = body.code.trim().toUpperCase().replace(/\s+/g, "");

    const pool = getDbAppPool();
    const mfaRes = await pool.query<MfaRow>(
      `SELECT secret_ciphertext, secret_iv, secret_auth_tag, totp_enabled, last_used_step
       FROM app.user_mfa
       WHERE user_id = $1`,
      [user.id]
    );

    const mfa = mfaRes.rows[0];
    if (!mfa) {
      return NextResponse.json(
        { error: "TOTP is not enrolled for this account" },
        { status: 400 }
      );
    }

    // 1. Check 6-digit TOTP first
    if (/^\d{6}$/.test(normalized)) {
      const secret = decryptSecret({
        ciphertext: mfa.secret_ciphertext,
        iv: mfa.secret_iv,
        authTag: mfa.secret_auth_tag,
      });

      const result = verifySync({
        secret,
        token: normalized,
        epochTolerance: 30,
      });

      if (!result.valid) {
        return NextResponse.json(
          { error: "Invalid authenticator code" },
          { status: 401 }
        );
      }

      const step =
        "timeStep" in result && typeof result.timeStep === "number"
          ? result.timeStep
          : Math.floor(Date.now() / 1000 / 30);

      if (
        mfa.last_used_step !== null &&
        step <= Number(mfa.last_used_step)
      ) {
        return NextResponse.json(
          { error: "Code already used. Wait for the next 30-second code." },
          { status: 401 }
        );
      }

      clearRateLimit(`mfa:${user.id}`);

      const isFirstActivation = !mfa.totp_enabled;
      const recoveryCodes = isFirstActivation ? generateRecoveryCodes(8) : null;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE app.user_mfa
           SET totp_enabled = TRUE,
               last_used_step = $2,
               verified_at = COALESCE(verified_at, now()),
               updated_at = now()
           WHERE user_id = $1`,
          [user.id, step]
        );

        await client.query(
          "UPDATE app.sessions SET mfa_verified = TRUE WHERE id = $1",
          [user.sessionId]
        );

        if (recoveryCodes) {
          await client.query(
            "DELETE FROM app.mfa_recovery_codes WHERE user_id = $1",
            [user.id]
          );
          for (const rc of recoveryCodes) {
            await client.query(
              `INSERT INTO app.mfa_recovery_codes (user_id, code_hash)
               VALUES ($1, $2)`,
              [user.id, hashToken(rc.replace(/-/g, ""))]
            );
          }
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
        action: isFirstActivation ? "mfa.enroll_complete" : "mfa.verify_totp",
        targetType: "user",
        targetId: user.id,
        headers: req.headers,
      });

      return NextResponse.json({
        ok: true,
        mfaVerified: true,
        recoveryCodes,
      });
    }

    // 2. Otherwise check one-time recovery code (only when TOTP already enabled)
    if (!mfa.totp_enabled) {
      return NextResponse.json(
        { error: "Enter the 6-digit code from your authenticator app" },
        { status: 400 }
      );
    }

    const codeHash = hashToken(normalized.replace(/-/g, ""));
    const client = await pool.connect();
    let consumed = false;
    try {
      await client.query("BEGIN");
      const rcRes = await client.query<{ id: string }>(
        `UPDATE app.mfa_recovery_codes
         SET used_at = now()
         WHERE id = (
           SELECT id FROM app.mfa_recovery_codes
           WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
           LIMIT 1
           FOR UPDATE
         )
         RETURNING id`,
        [user.id, codeHash]
      );

      if (rcRes.rows.length > 0) {
        consumed = true;
        await client.query(
          "UPDATE app.sessions SET mfa_verified = TRUE WHERE id = $1",
          [user.sessionId]
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    if (!consumed) {
      return NextResponse.json(
        { error: "Invalid TOTP or recovery code" },
        { status: 401 }
      );
    }

    clearRateLimit(`mfa:${user.id}`);
    await writeAuditLog({
      userId: user.id,
      action: "mfa.verify_recovery_code",
      targetType: "user",
      targetId: user.id,
      headers: req.headers,
    });

    return NextResponse.json({
      ok: true,
      mfaVerified: true,
      recoveryCodeUsed: true,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid verification code format" },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
