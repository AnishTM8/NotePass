import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth(req.headers);
    const { id } = await context.params;

    const res = await queryApp<{
      file_name: string;
      mime_type: string;
      storage_path: string;
    }>(
      `SELECT file_name, mime_type, storage_path
       FROM docs_assets.attachments
       WHERE id = $1`,
      [id]
    );

    const row = res.rows[0];
    if (!row) {
      return NextResponse.json(
        { error: "Attachment not found" },
        { status: 404 }
      );
    }

    const uploadsDir = path.resolve(process.env.UPLOADS_DIR || "/data/uploads");
    const fullPath = path.resolve(uploadsDir, row.storage_path);
    if (!fullPath.startsWith(uploadsDir + path.sep)) {
      return NextResponse.json({ error: "Invalid file path" }, { status: 400 });
    }

    const data = await fs.readFile(fullPath);
    const safeDownloadName = row.file_name.replace(/["\r\n]/g, "_");

    return new NextResponse(data, {
      status: 200,
      headers: {
        "Content-Type": row.mime_type,
        "Content-Disposition": `attachment; filename="${safeDownloadName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
