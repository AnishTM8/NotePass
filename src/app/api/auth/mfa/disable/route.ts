import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers);

    if (user.mfaRequired) {
      return NextResponse.json(
        { error: "MFA is enforced by your administrator and cannot be disabled" },
        { status: 403 }
      );
    }

    await queryApp("DELETE FROM app.user_mfa WHERE user_id = $1", [user.id]);
    await queryApp("DELETE FROM app.mfa_recovery_codes WHERE user_id = $1", [
      user.id,
    ]);

    await writeAuditLog({
      userId: user.id,
      action: "mfa.disable",
      targetType: "user",
      targetId: user.id,
      headers: req.headers,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
