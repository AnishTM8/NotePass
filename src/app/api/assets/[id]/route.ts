import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";

const updateAssetSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  assetType: z.string().min(1).max(80).optional(),
  hostname: z.string().max(255).nullable().optional(),
  ipAddress: z.string().max(64).nullable().optional(),
  vlan: z.string().max(64).nullable().optional(),
  serialNumber: z.string().max(120).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  tags: z.array(z.string().max(60)).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(req.headers, { minRole: "tech" });
    const { id } = await context.params;
    const body = updateAssetSchema.parse(await req.json());

    const res = await queryApp<{ id: string; company_id: string }>(
      `UPDATE docs_assets.assets
       SET name = COALESCE($1, name),
           asset_type = COALESCE($2, asset_type),
           hostname = CASE WHEN $3::boolean THEN $4 ELSE hostname END,
           ip_address = CASE WHEN $5::boolean THEN $6::inet ELSE ip_address END,
           vlan = CASE WHEN $7::boolean THEN $8 ELSE vlan END,
           serial_number = CASE WHEN $9::boolean THEN $10 ELSE serial_number END,
           location = CASE WHEN $11::boolean THEN $12 ELSE location END,
           tags = COALESCE($13, tags),
           updated_at = now()
       WHERE id = $14
       RETURNING id, company_id, name, asset_type, hostname, ip_address::text, vlan, serial_number, location, tags, updated_at`,
      [
        body.name?.trim() ?? null,
        body.assetType?.trim() ?? null,
        body.hostname !== undefined,
        body.hostname?.trim() || null,
        body.ipAddress !== undefined,
        body.ipAddress?.trim() || null,
        body.vlan !== undefined,
        body.vlan?.trim() || null,
        body.serialNumber !== undefined,
        body.serialNumber?.trim() || null,
        body.location !== undefined,
        body.location?.trim() || null,
        body.tags ?? null,
        id,
      ]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    await writeAuditLog({
      userId: user.id,
      companyId: res.rows[0].company_id,
      action: "asset.update",
      targetType: "asset",
      targetId: id,
      headers: req.headers,
    });

    return NextResponse.json({ asset: res.rows[0] });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid asset update", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
