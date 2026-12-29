import { NextRequest, NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers);

    const [companies, assets, docs, credentials, attachments] =
      await Promise.all([
        queryApp(
          `SELECT id, name, slug, archived_at
           FROM app.companies
           WHERE is_archived = TRUE
           ORDER BY archived_at DESC NULLS LAST`
        ),
        queryApp(
          `SELECT a.id, a.name, a.asset_type, a.archived_at, c.name AS company_name, c.slug AS company_slug
           FROM docs_assets.assets a
           INNER JOIN app.companies c ON c.id = a.company_id
           WHERE a.is_archived = TRUE
           ORDER BY a.archived_at DESC NULLS LAST`
        ),
        queryApp(
          `SELECT d.id, d.title, d.slug, d.archived_at, c.name AS company_name, c.slug AS company_slug
           FROM docs_assets.docs d
           INNER JOIN app.companies c ON c.id = d.company_id
           WHERE d.is_archived = TRUE
           ORDER BY d.archived_at DESC NULLS LAST`
        ),
        queryApp(
          `SELECT v.id, v.title, v.scope, v.username_hint, v.archived_at, c.name AS company_name, c.slug AS company_slug
           FROM vault.metadata v
           LEFT JOIN app.companies c ON c.id = v.company_id
           WHERE v.is_archived = TRUE
             AND (v.scope = 'company' OR (v.scope = 'personal' AND v.owner_user_id = $1))
           ORDER BY v.archived_at DESC NULLS LAST`,
          [user.id]
        ),
        queryApp(
          `SELECT f.id, f.file_name, f.mime_type, f.size_bytes, f.archived_at, c.name AS company_name, c.slug AS company_slug
           FROM docs_assets.attachments f
           INNER JOIN app.companies c ON c.id = f.company_id
           WHERE f.is_archived = TRUE
           ORDER BY f.archived_at DESC NULLS LAST`
        ),
      ]);

    return NextResponse.json({
      companies: companies.rows,
      assets: assets.rows,
      docs: docs.rows,
      credentials: credentials.rows,
      attachments: attachments.rows,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
