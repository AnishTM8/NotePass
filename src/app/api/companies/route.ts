import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { toSlug } from "@/lib/slug";

export const dynamic = "force-dynamic";

const createCompanySchema = z.object({
  name: z.string().min(2).max(160),
  slug: z.string().min(2).max(80).optional(),
  notes: z.string().max(10_000).optional(),
});

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req.headers);

    const res = await queryApp(
      `SELECT
         c.id,
         c.name,
         c.slug,
         c.notes,
         c.is_archived,
         c.created_at,
         c.updated_at,
         (SELECT COUNT(*)::int FROM docs_assets.assets a WHERE a.company_id = c.id AND a.is_archived = FALSE) AS asset_count,
         (SELECT COUNT(*)::int FROM docs_assets.docs d WHERE d.company_id = c.id AND d.is_archived = FALSE) AS doc_count,
         (SELECT COUNT(*)::int FROM vault.metadata v WHERE v.company_id = c.id AND v.scope = 'company' AND v.is_archived = FALSE) AS vault_count,
         (SELECT COUNT(*)::int FROM docs_assets.attachments f WHERE f.company_id = c.id AND f.is_archived = FALSE) AS attachment_count
       FROM app.companies c
       WHERE c.is_archived = FALSE
       ORDER BY c.name ASC`
    );

    return NextResponse.json({ companies: res.rows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const body = createCompanySchema.parse(await req.json());
    const slug = toSlug(body.slug || body.name);

    if (!slug) {
      return NextResponse.json(
        { error: "Company slug could not be generated" },
        { status: 400 }
      );
    }

    const res = await queryApp<{
      id: string;
      name: string;
      slug: string;
      notes: string | null;
      created_at: string;
    }>(
      `INSERT INTO app.companies (name, slug, notes, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, slug, notes, created_at`,
      [body.name.trim(), slug, body.notes?.trim() || null, user.id]
    );

    const company = res.rows[0];
    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "company.create",
      targetType: "company",
      targetId: company.id,
      headers: req.headers,
      metadata: { name: company.name, slug: company.slug },
    });

    return NextResponse.json({ company }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid company data", details: err.issues },
        { status: 400 }
      );
    }
    const pgErr = err as { code?: string };
    if (pgErr.code === "23505") {
      return NextResponse.json(
        { error: "Company name or slug already exists" },
        { status: 409 }
      );
    }
    return authErrorResponse(err);
  }
}
