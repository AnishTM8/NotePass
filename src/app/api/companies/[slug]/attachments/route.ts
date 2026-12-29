import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { resolveCompanyBySlug } from "@/lib/slug";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/json",
]);

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "file";
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    await requireAuth(req.headers);
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const res = await queryApp(
      `SELECT id, file_name, mime_type, size_bytes, doc_id, asset_id, created_at
       FROM docs_assets.attachments
       WHERE company_id = $1 AND is_archived = FALSE
       ORDER BY created_at DESC`,
      [company.id]
    );

    return NextResponse.json({ attachments: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    const docId = formData.get("docId")?.toString() || null;
    const assetId = formData.get("assetId")?.toString() || null;

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Missing file in form data" },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: `File size must be between 1 byte and 25 MB` },
        { status: 400 }
      );
    }

    const mimeType = file.type || "application/octet-stream";
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        { error: `Unsupported file type: ${mimeType}` },
        { status: 400 }
      );
    }

    const uploadsDir = process.env.UPLOADS_DIR || "/data/uploads";
    const safeName = sanitizeFileName(file.name);
    const relativePath = path.join(company.id, `${randomUUID()}-${safeName}`);
    const fullPath = path.join(uploadsDir, relativePath);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(fullPath, buffer);

    const res = await queryApp<{ id: string }>(
      `INSERT INTO docs_assets.attachments
         (company_id, doc_id, asset_id, file_name, mime_type, size_bytes, storage_path, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, file_name, mime_type, size_bytes, doc_id, asset_id, created_at`,
      [
        company.id,
        docId,
        assetId,
        file.name.slice(0, 255),
        mimeType,
        file.size,
        relativePath,
        user.id,
      ]
    );

    const attachment = res.rows[0];
    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "file.upload",
      targetType: "attachment",
      targetId: attachment.id,
      headers: req.headers,
      metadata: {
        fileName: file.name,
        mimeType,
        sizeBytes: file.size,
      },
    });

    return NextResponse.json({ attachment }, { status: 201 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
