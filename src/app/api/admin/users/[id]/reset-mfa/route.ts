import { NextRequest, NextResponse } from "next/server";
import { getDbAppPool } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAuth(req.headers, { minRole: "admin" });
    const { id } = await context.params;

    const pool = getDbAppPool();
    const client = await pool.connect();
    let targetEmail: string;

    try {
      await client.query("BEGIN");
      const userRes = await client.query<{ id: string; email: string }>(
        "SELECT id, email FROM app.users WHERE id = $1",
        [id]
      );
      if (userRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
      targetEmail = userRes.rows[0].email;

      await client.query("DELETE FROM app.user_mfa WHERE user_id = $1", [id]);
      await client.query("DELETE FROM app.mfa_recovery_codes WHERE user_id = $1", [id]);
      await client.query("DELETE FROM app.sessions WHERE user_id = $1", [id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await writeAuditLog({
      userId: admin.id,
      action: "user.mfa_reset",
      targetType: "user",
      targetId: id,
      headers: req.headers,
      metadata: { targetEmail, sessionsRevoked: true },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
