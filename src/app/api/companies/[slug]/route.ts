import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { resolveCompanyBySlug } from "@/lib/slug";

export const dynamic = "force-dynamic";

const updateCompanySchema = z.object({
  name: z.string().min(2).max(160).optional(),
  notes: z.string().max(10_000).nullable().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    await requireAuth(req.headers);
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug, true);

    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const [assetsRes, docsRes, vaultRes, attachmentsRes] = await Promise.all([
      queryApp(
        `SELECT id, name, asset_type, hostname, ip_address::text, vlan, serial_number, location, tags, is_archived, archived_at, updated_at
         FROM docs_assets.assets
         WHERE company_id = $1
         ORDER BY is_archived ASC, name ASC`,
        [company.id]
      ),
      queryApp(
        `SELECT id, title, slug, folder_path, content_md, tags, asset_id, is_archived, archived_at, updated_at
         FROM docs_assets.docs
         WHERE company_id = $1
         ORDER BY is_archived ASC, updated_at DESC`,
        [company.id]
      ),
      queryApp(
        `SELECT id, title, username_hint, url, asset_id, doc_id, tags, min_role, has_otp, is_archived, archived_at, updated_at
         FROM vault.metadata
         WHERE company_id = $1 AND scope = 'company'
         ORDER BY is_archived ASC, title ASC`,
        [company.id]
      ),
      queryApp(
        `SELECT id, file_name, mime_type, size_bytes, doc_id, asset_id, is_archived, archived_at, created_at
         FROM docs_assets.attachments
         WHERE company_id = $1
         ORDER BY is_archived ASC, created_at DESC`,
        [company.id]
      ),
    ]);

    return NextResponse.json({
      company,
      assets: assetsRes.rows,
      docs: docsRes.rows,
      vault: vaultRes.rows,
      attachments: attachmentsRes.rows,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const { slug } = await context.params;
    const company = await resolveCompanyBySlug(slug, false);

    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const body = updateCompanySchema.parse(await req.json());
    const res = await queryApp(
      `UPDATE app.companies
       SET name = COALESCE($1, name),
           notes = CASE WHEN $2::boolean THEN $3 ELSE notes END,
           updated_at = now()
       WHERE id = $4
       RETURNING id, name, slug, notes, updated_at`,
      [
        body.name?.trim() ?? null,
        body.notes !== undefined,
        body.notes ?? null,
        company.id,
      ]
    );

    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "company.update",
      targetType: "company",
      targetId: company.id,
      headers: req.headers,
    });

    return NextResponse.json({ company: res.rows[0] });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid company update", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
