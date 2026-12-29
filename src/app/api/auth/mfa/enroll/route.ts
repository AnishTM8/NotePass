import { NextRequest, NextResponse } from "next/server";
import { generateSecret, generateURI } from "otplib";
import QRCode from "qrcode";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { encryptSecret } from "@/lib/vault-crypto";
import { writeAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers, { allowPendingMfa: true });

    const existing = await queryApp<{ totp_enabled: boolean }>(
      "SELECT totp_enabled FROM app.user_mfa WHERE user_id = $1",
      [user.id]
    );

    if (existing.rows[0]?.totp_enabled && !user.mfaVerified) {
      return NextResponse.json(
        { error: "Complete existing MFA verification before re-enrolling" },
        { status: 403 }
      );
    }

    const secret = generateSecret();
    const otpauthUrl = generateURI({
      issuer: "Notepass",
      label: user.email,
      secret,
    });
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, {
      width: 240,
      margin: 2,
    });

    const encrypted = encryptSecret(secret);

    await queryApp(
      `INSERT INTO app.user_mfa
         (user_id, secret_ciphertext, secret_iv, secret_auth_tag, key_version, totp_enabled, last_used_step, verified_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, FALSE, NULL, NULL, now())
       ON CONFLICT (user_id) DO UPDATE SET
         secret_ciphertext = EXCLUDED.secret_ciphertext,
         secret_iv = EXCLUDED.secret_iv,
         secret_auth_tag = EXCLUDED.secret_auth_tag,
         key_version = EXCLUDED.key_version,
         totp_enabled = FALSE,
         last_used_step = NULL,
         verified_at = NULL,
         updated_at = now()`,
      [
        user.id,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
      ]
    );

    await writeAuditLog({
      userId: user.id,
      action: "mfa.enroll_start",
      targetType: "user",
      targetId: user.id,
      headers: req.headers,
    });

    return NextResponse.json({
      otpauthUrl,
      qrDataUrl,
      manualSecret: secret,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
