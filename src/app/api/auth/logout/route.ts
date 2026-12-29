import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import {
  clearSessionCookie,
  getAuthenticatedUser,
  hashToken,
  parseSessionCookie,
} from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req.headers);
    const token = parseSessionCookie(req.headers);

    if (token) {
      await queryApp("DELETE FROM app.sessions WHERE token_hash = $1", [
        hashToken(token),
      ]);
    }

    if (user) {
      await writeAuditLog({
        userId: user.id,
        action: "auth.logout",
        targetType: "user",
        targetId: user.id,
        headers: req.headers,
      });
    }

    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response, req.headers);
    return response;
  } catch (err) {
    console.error("[notepass] logout error:", err);
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response, req.headers);
    return response;
  }
}
