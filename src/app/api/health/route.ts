import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { queryApp } from "@/lib/db-app";
import { queryAi } from "@/lib/db-ai";

export const dynamic = "force-dynamic";

interface CheckResult {
  ok: boolean;
  [key: string]: unknown;
}

async function checkDbApp(): Promise<CheckResult> {
  try {
    const res = await queryApp<{ current_user: string }>(
      "SELECT current_user"
    );
    return {
      ok: true,
      user: res.rows[0]?.current_user ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function assertAiDenied(tableName: string): Promise<{
  denied: boolean;
  code?: string;
  error?: string;
}> {
  try {
    await queryAi(`SELECT 1 FROM ${tableName} LIMIT 1`);
    return {
      denied: false,
      error: `SECURITY VIOLATION: dbAi was able to query ${tableName}`,
    };
  } catch (err) {
    const pgErr = err as { code?: string; message?: string };
    // PostgreSQL 42501 = insufficient_privilege
    if (pgErr.code === "42501") {
      return { denied: true, code: pgErr.code };
    }
    return {
      denied: false,
      code: pgErr.code,
      error: pgErr.message ?? String(err),
    };
  }
}

async function checkDbAi(): Promise<CheckResult> {
  try {
    const userRes = await queryAi<{ current_user: string }>(
      "SELECT current_user"
    );
    await queryAi("SELECT 1 FROM vault.ai_company_metadata LIMIT 1");

    const [secretsCheck, metadataCheck] = await Promise.all([
      assertAiDenied("vault.secrets"),
      assertAiDenied("vault.metadata"),
    ]);

    const ok = secretsCheck.denied && metadataCheck.denied;
    return {
      ok,
      user: userRes.rows[0]?.current_user ?? null,
      safeViewReadable: true,
      deniedTables: {
        "vault.secrets": secretsCheck,
        "vault.metadata": metadataCheck,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkUploadsDir(): Promise<CheckResult> {
  const uploadsDir = process.env.UPLOADS_DIR || "/data/uploads";
  const probeFile = path.join(
    uploadsDir,
    `.healthcheck-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`
  );

  try {
    await fs.mkdir(uploadsDir, { recursive: true });
    await fs.writeFile(probeFile, "ok", "utf8");
    await fs.unlink(probeFile);
    return {
      ok: true,
      path: uploadsDir,
    };
  } catch (err) {
    return {
      ok: false,
      path: uploadsDir,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function checkOllama(): Promise<CheckResult> {
  const baseUrl = (
    process.env.OLLAMA_BASE_URL || "http://host.docker.internal:11434"
  ).replace(/\/+$/, "");
  const url = `${baseUrl}/api/tags`;

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });

    if (!res.ok) {
      return {
        ok: false,
        url,
        status: res.status,
      };
    }

    const data = (await res.json()) as {
      models?: Array<{ name?: string }>;
    };
    const models = (data.models ?? [])
      .map((m) => m.name)
      .filter((name): name is string => Boolean(name));

    return {
      ok: true,
      url,
      status: res.status,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      url,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function GET() {
  const [dbApp, dbAi, uploads, ollama] = await Promise.all([
    checkDbApp(),
    checkDbAi(),
    checkUploadsDir(),
    checkOllama(),
  ]);

  const allHealthy = dbApp.ok && dbAi.ok && uploads.ok && ollama.ok;

  return NextResponse.json(
    {
      status: allHealthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      checks: {
        dbApp,
        dbAi,
        uploads,
        ollama,
      },
    },
    { status: allHealthy ? 200 : 503 }
  );
}
