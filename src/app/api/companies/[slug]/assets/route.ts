import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { resolveCompanyBySlug } from "@/lib/slug";

export const dynamic = "force-dynamic";

const assetSchema = z.object({
  name: z.string().min(1).max(200),
  assetType: z.string().min(1).max(80),
  hostname: z.string().max(255).optional().nullable(),
  ipAddress: z.string().max(64).optional().nullable(),
  vlan: z.string().max(64).optional().nullable(),
  serialNumber: z.string().max(120).optional().nullable(),
  location: z.string().max(200).optional().nullable(),
  tags: z.array(z.string().max(60)).optional().default([]),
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
      `SELECT id, name, asset_type, hostname, ip_address::text, vlan, serial_number, location, tags, custom_fields, created_at, updated_at
       FROM docs_assets.assets
       WHERE company_id = $1 AND is_archived = FALSE
       ORDER BY name ASC`,
      [company.id]
    );

    return NextResponse.json({ assets: res.rows });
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

    const body = assetSchema.parse(await req.json());
    const ipVal = body.ipAddress?.trim() || null;

    const res = await queryApp<{ id: string }>(
      `INSERT INTO docs_assets.assets
         (company_id, name, asset_type, hostname, ip_address, vlan, serial_number, location, tags, created_by)
       VALUES ($1, $2, $3, $4, $5::inet, $6, $7, $8, $9, $10)
       RETURNING id, name, asset_type, hostname, ip_address::text, vlan, serial_number, location, tags, created_at`,
      [
        company.id,
        body.name.trim(),
        body.assetType.trim(),
        body.hostname?.trim() || null,
        ipVal,
        body.vlan?.trim() || null,
        body.serialNumber?.trim() || null,
        body.location?.trim() || null,
        body.tags,
        user.id,
      ]
    );

    const asset = res.rows[0];
    await writeAuditLog({
      userId: user.id,
      companyId: company.id,
      action: "asset.create",
      targetType: "asset",
      targetId: asset.id,
      headers: req.headers,
      metadata: { name: body.name.trim(), assetType: body.assetType.trim() },
    });

    return NextResponse.json({ asset }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid asset data", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
