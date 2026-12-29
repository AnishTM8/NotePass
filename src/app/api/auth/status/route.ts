import { NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { runMigrations } from "@/lib/migrate";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await runMigrations();
    const res = await queryApp<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM app.users"
    );
    const count = Number(res.rows[0]?.count ?? "0");
    return NextResponse.json({ needsBootstrap: count === 0 });
  } catch (err) {
    console.error("[notepass] auth/status error:", err);
    return NextResponse.json(
      { error: "Failed to check auth status" },
      { status: 500 }
    );
  }
}
