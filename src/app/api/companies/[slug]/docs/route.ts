import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { resolveCompanyBySlug, toSlug } from "@/lib/slug";
import { syncDocEmbeddings } from "@/lib/doc-indexer";

export const dynamic = "force-dynamic";

const createDocSchema = z.object({
  title: z.string().min(1).max(200),
  slug: z.string().max(100).optional(),
  folderPath: z.string().max(255).optional().default("/"),
  contentMd: z.string().min(1).max(200_000),
  tags: z.array(z.string().max(60)).optional().default([]),
  assetId: z.string().uuid().optional().nullable(),
});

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
      `SELECT id, title, slug, folder_path, content_md, tags, asset_id, created_at, updated_at
       FROM docs_assets.docs
       WHERE company_id = $1 AND is_archived = FALSE
       ORDER BY updated_at DESC`,
      [company.id]
    );

    return NextResponse.json({ docs: res.rows });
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

    const body = createDocSchema.parse(await req.json());
    const docSlug =
      toSlug(body.slug || body.title) || `doc-${Date.now().toString(36)}`;

    const res = await queryApp<{
      id: string;
      company_id: string;
      title: string;
      slug: string;
      folder_path: string;
      content_md: string;
      tags: string[];
      asset_id: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO docs_assets.docs
         (company_id, title, slug, folder_path, content_md, tags, asset_id, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       RETURNING id, company_id, title, slug, folder_path, content_md, tags, asset_id, created_at, updated_at`,
      [
        company.id,
        body.title.trim(),
        docSlug,
        body.folderPath.trim() || "/",
        body.contentMd,
        body.tags,
        body.assetId ?? null,
        user.id,
      ]
    );

    const doc = res.rows[0];
    const indexResult = await syncDocEmbeddings({
      docId: doc.id,
      companyId: company.id,
      title: doc.title,
      contentMd: doc.content_md,
      isArchived: false,
    });

    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "doc.create",
      targetType: "doc",
      targetId: doc.id,
      headers: req.headers,
      metadata: { title: doc.title, indexedChunks: indexResult.indexedChunks },
    });

    return NextResponse.json({ doc, indexing: indexResult }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid document payload", details: err.issues },
        { status: 400 }
      );
    }
    const pgErr = err as { code?: string };
    if (pgErr.code === "23505") {
      return NextResponse.json(
        { error: "A document with this slug already exists for this company" },
        { status: 409 }
      );
    }
    return authErrorResponse(err);
  }
}
