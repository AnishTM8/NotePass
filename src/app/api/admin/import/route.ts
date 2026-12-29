import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAuth } from "@/lib/auth";
import { ConflictStrategy, runHuduImport } from "@/lib/hudu-import";

export const dynamic = "force-dynamic";

async function readOptionalFileBuffer(
  formData: FormData,
  key: string
): Promise<Buffer | undefined> {
  const entry = formData.get(key);
  if (entry instanceof File && entry.size > 0) {
    return Buffer.from(await entry.arrayBuffer());
  }
  return undefined;
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAuth(req.headers, { minRole: "admin" });
    const formData = await req.formData();

    const modeRaw = formData.get("mode")?.toString() || "dry-run";
    const mode = modeRaw === "commit" ? "commit" : "dry-run";

    const conflictRaw =
      formData.get("conflictStrategy")?.toString() || "skip";
    const conflictStrategy: ConflictStrategy =
      conflictRaw === "create" ? "create" : "skip";

    const zipBuffer = await readOptionalFileBuffer(formData, "zipFile");
    const companies = await readOptionalFileBuffer(formData, "companiesCsv");
    const assets = await readOptionalFileBuffer(formData, "assetsCsv");
    const docs = await readOptionalFileBuffer(formData, "docsCsv");
    const passwords = await readOptionalFileBuffer(formData, "passwordsCsv");

    if (!zipBuffer && !companies && !assets && !docs && !passwords) {
      return NextResponse.json(
        { error: "Upload a ZIP bundle or at least one CSV file" },
        { status: 400 }
      );
    }

    const result = await runHuduImport({
      mode,
      conflictStrategy,
      adminUserId: admin.id,
      headers: req.headers,
      zipBuffer,
      csvBuffers: { companies, assets, docs, passwords },
    });

    return NextResponse.json(result);
  } catch (err) {
    return authErrorResponse(err);
  }
}
