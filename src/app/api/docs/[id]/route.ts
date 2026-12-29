import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { syncDocEmbeddings } from "@/lib/doc-indexer";

export const dynamic = "force-dynamic";

const updateDocSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  folderPath: z.string().max(255).optional(),
  contentMd: z.string().min(1).max(200_000).optional(),
  tags: z.array(z.string().max(60)).optional(),
  assetId: z.string().uuid().nullable().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth(req.headers);
    const { id } = await context.params;
    const res = await queryApp(
      `SELECT d.*, c.name AS company_name, c.slug AS company_slug
       FROM docs_assets.docs d
       INNER JOIN app.companies c ON c.id = d.company_id
       WHERE d.id = $1`,
      [id]
    );
    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }
    return NextResponse.json({ doc: res.rows[0] });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const { id } = await context.params;
    const body = updateDocSchema.parse(await req.json());

    const res = await queryApp<{
      id: string;
      company_id: string;
      title: string;
      content_md: string;
      is_archived: boolean;
    }>(
      `UPDATE docs_assets.docs
       SET title = COALESCE($1, title),
           folder_path = COALESCE($2, folder_path),
           content_md = COALESCE($3, content_md),
           tags = COALESCE($4, tags),
           asset_id = CASE WHEN $5::boolean THEN $6 ELSE asset_id END,
           updated_by = $7,
           updated_at = now()
       WHERE id = $8
       RETURNING *`,
      [
        body.title?.trim() ?? null,
        body.folderPath?.trim() ?? null,
        body.contentMd ?? null,
        body.tags ?? null,
        body.assetId !== undefined,
        body.assetId ?? null,
        user.id,
        id,
      ]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const doc = res.rows[0];
    const indexResult = await syncDocEmbeddings({
      docId: doc.id,
      companyId: doc.company_id,
      title: doc.title,
      contentMd: doc.content_md,
      isArchived: doc.is_archived,
    });

    await writeAuditLog({
      userId: user.id,
      companyId: doc.company_id,
      action: "doc.update",
      targetType: "doc",
      targetId: doc.id,
      headers: req.headers,
      metadata: { indexedChunks: indexResult.indexedChunks },
    });

    return NextResponse.json({ doc, indexing: indexResult });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid document update", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
