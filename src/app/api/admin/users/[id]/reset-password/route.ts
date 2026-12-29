import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDbAppPool } from "@/lib/db-app";
import { authErrorResponse, hashPassword, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

const resetPasswordSchema = z.object({
  password: z.string().min(10, "Password must be at least 10 characters").max(200),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAuth(req.headers, { minRole: "admin" });
    const { id } = await context.params;
    const body = resetPasswordSchema.parse(await req.json());
    const passwordHash = await hashPassword(body.password);

    const pool = getDbAppPool();
    const client = await pool.connect();
    let targetEmail: string;

    try {
      await client.query("BEGIN");
      const res = await client.query<{ id: string; email: string }>(
        `UPDATE app.users
         SET password_hash = $1, updated_at = now()
         WHERE id = $2
         RETURNING id, email`,
        [passwordHash, id]
      );

      if (res.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      targetEmail = res.rows[0].email;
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
      action: "user.password_reset",
      targetType: "user",
      targetId: id,
      headers: req.headers,
      metadata: { targetEmail, sessionsRevoked: true },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "Invalid password", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
