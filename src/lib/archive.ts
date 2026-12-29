import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { queryApp } from "@/lib/db-app";
import { authErrorResponse, hasRequiredRole, requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { syncDocEmbeddings } from "@/lib/doc-indexer";

const archiveSchema = z.object({
  targetType: z.enum(["company", "asset", "doc", "credential", "attachment"]),
  id: z.string().uuid(),
});

export async function handleArchiveState(
  req: NextRequest,
  archive: boolean
): Promise<NextResponse> {
  try {
    const user = await requireAuth(req.headers);
    const body = archiveSchema.parse(await req.json());
    const actionPrefix = archive ? "archive" : "restore";

    let companyId: string | null = null;

    if (body.targetType === "credential") {
      const metaRes = await queryApp<{
        id: string;
        scope: "company" | "personal";
        company_id: string | null;
        owner_user_id: string | null;
      }>(
        `SELECT id, scope, company_id, owner_user_id
         FROM vault.metadata
         WHERE id = $1`,
        [body.id]
      );
      const row = metaRes.rows[0];
      if (!row) {
        return NextResponse.json(
          { error: "Credential not found" },
          { status: 404 }
        );
      }
      if (row.scope === "personal") {
        if (row.owner_user_id !== user.id) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      } else if (!hasRequiredRole(user.role, "tech")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      companyId = row.company_id;
      await queryApp(
        `UPDATE vault.metadata
         SET is_archived = $1, archived_at = CASE WHEN $1 THEN now() ELSE NULL END, updated_at = now()
         WHERE id = $2`,
        [archive, body.id]
      );
    } else {
      if (!hasRequiredRole(user.role, "tech")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      if (body.targetType === "company") {
        const res = await queryApp<{ id: string }>(
          `UPDATE app.companies
           SET is_archived = $1, archived_at = CASE WHEN $1 THEN now() ELSE NULL END, updated_at = now()
           WHERE id = $2
           RETURNING id`,
          [archive, body.id]
        );
        if (res.rows.length === 0) {
          return NextResponse.json(
            { error: "Company not found" },
            { status: 404 }
          );
        }
        companyId = body.id;
      } else if (body.targetType === "asset") {
        const res = await queryApp<{ company_id: string }>(
          `UPDATE docs_assets.assets
           SET is_archived = $1, archived_at = CASE WHEN $1 THEN now() ELSE NULL END, updated_at = now()
           WHERE id = $2
           RETURNING company_id`,
          [archive, body.id]
        );
        if (res.rows.length === 0) {
          return NextResponse.json(
            { error: "Asset not found" },
            { status: 404 }
          );
        }
        companyId = res.rows[0].company_id;
      } else if (body.targetType === "doc") {
        const res = await queryApp<{
          id: string;
          company_id: string;
          title: string;
          content_md: string;
        }>(
          `UPDATE docs_assets.docs
           SET is_archived = $1, archived_at = CASE WHEN $1 THEN now() ELSE NULL END, updated_at = now()
           WHERE id = $2
           RETURNING id, company_id, title, content_md`,
          [archive, body.id]
        );
        if (res.rows.length === 0) {
          return NextResponse.json(
            { error: "Document not found" },
            { status: 404 }
          );
        }
        const doc = res.rows[0];
        companyId = doc.company_id;
        await syncDocEmbeddings({
          docId: doc.id,
          companyId: doc.company_id,
          title: doc.title,
          contentMd: doc.content_md,
          isArchived: archive,
        });
      } else if (body.targetType === "attachment") {
        const res = await queryApp<{ company_id: string }>(
          `UPDATE docs_assets.attachments
           SET is_archived = $1, archived_at = CASE WHEN $1 THEN now() ELSE NULL END
           WHERE id = $2
           RETURNING company_id`,
          [archive, body.id]
        );
        if (res.rows.length === 0) {
          return NextResponse.json(
            { error: "Attachment not found" },
            { status: 404 }
          );
        }
        companyId = res.rows[0].company_id;
      }
    }

    await writeAuditLog({
      userId: user.id,
      companyId,
      action: `${body.targetType}.${actionPrefix}`,
      targetType: body.targetType,
      targetId: body.id,
      headers: req.headers,
    });

    return NextResponse.json({ ok: true, isArchived: archive });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid archive payload", details: err.issues },
        { status: 400 }
      );
    }
    return authErrorResponse(err);
  }
}
