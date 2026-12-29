import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers, { allowPendingMfa: true });
    const needsMfa = user.totpEnabled || user.mfaRequired;
    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        mfaRequired: user.mfaRequired,
        totpEnabled: user.totpEnabled,
        mfaVerified: user.mfaVerified,
        needsMfaChallenge: needsMfa && !user.mfaVerified,
        needsMfaSetup: user.mfaRequired && !user.totpEnabled,
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
