import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req.headers, { minRole: "admin" });

    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action")?.trim() || null;
    const targetType = searchParams.get("targetType")?.trim() || null;
    const limit = Math.min(
      200,
      Math.max(10, Number(searchParams.get("limit") || "100"))
    );

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (action) {
      params.push(action);
      conditions.push(`l.action = $${params.length}`);
    }
    if (targetType) {
      params.push(targetType);
      conditions.push(`l.target_type = $${params.length}`);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(limit);

    const res = await queryApp(
      `SELECT
         l.id,
         l.action,
         l.target_type,
         l.target_id,
         l.ip_address::text AS ip_address,
         l.metadata,
         l.created_at,
         u.email AS user_email,
         u.display_name AS user_name,
         c.name AS company_name,
         c.slug AS company_slug
       FROM app.audit_logs l
       LEFT JOIN app.users u ON u.id = l.user_id
       LEFT JOIN app.companies c ON c.id = l.company_id
       ${where}
       ORDER BY l.created_at DESC
       LIMIT $${params.length}`,
      params
    );

    return NextResponse.json({ logs: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}
