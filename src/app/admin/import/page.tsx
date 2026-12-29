"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, FileArchive, Play, Upload } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface ImportEntitySummary {
  total: number;
  toCreate: number;
  toSkip: number;
  created: number;
  skipped: number;
}

interface ImportResult {
  mode: "dry-run" | "commit";
  conflictStrategy: "skip" | "create";
  summary: {
    companies: ImportEntitySummary;
    assets: ImportEntitySummary;
    docs: ImportEntitySummary;
    passwords: ImportEntitySummary;
    attachments: ImportEntitySummary;
  };
  warnings: string[];
  errors: string[];
}

export default function AdminHuduImportPage() {
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [companiesCsv, setCompaniesCsv] = useState<File | null>(null);
  const [assetsCsv, setAssetsCsv] = useState<File | null>(null);
  const [docsCsv, setDocsCsv] = useState<File | null>(null);
  const [passwordsCsv, setPasswordsCsv] = useState<File | null>(null);
  const [conflictStrategy, setConflictStrategy] = useState<"skip" | "create">(
    "skip"
  );

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function runImport(mode: "dry-run" | "commit") {
    setRunning(true);
    setError(null);

    try {
      const fd = new FormData();
      fd.append("mode", mode);
      fd.append("conflictStrategy", conflictStrategy);
      if (zipFile) fd.append("zipFile", zipFile);
      if (companiesCsv) fd.append("companiesCsv", companiesCsv);
      if (assetsCsv) fd.append("assetsCsv", assetsCsv);
      if (docsCsv) fd.append("docsCsv", docsCsv);
      if (passwordsCsv) fd.append("passwordsCsv", passwordsCsv);

      const res = await fetch("/api/admin/import", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Import failed");
        return;
      }
      setResult(data);
    } catch {
      setError("Network error during import");
    } finally {
      setRunning(false);
    }
  }

  return (
    <AppShell>
      {(user) =>
        user.role !== "admin" ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
            Admin role required.
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Link
                  href="/admin/users"
                  className="mb-2 inline-flex items-center gap-1 text-xs text-purple-400 hover:text-purple-300"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Admin Users
                </Link>
                <h1 className="flex items-center gap-2 text-2xl font-semibold text-white">
                  <FileArchive className="h-6 w-6 text-purple-400" />
                  Hudu CSV / ZIP Importer
                </h1>
                <p className="text-xs text-slate-400">
                  Import multi-company Hudu exports (companies, assets, docs,
                  AES-256-GCM encrypted passwords, and attachments). Never
                  exposes secrets to AI.
                </p>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-red-500/15 p-4 text-sm text-red-300">
                {error}
              </div>
            )}

            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs text-slate-300 sm:col-span-2">
                  ZIP Bundle (CSVs + optional attachments/company-slug/ files)
                  <input
                    type="file"
                    accept=".zip"
                    onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  companies.csv (optional)
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) =>
                      setCompaniesCsv(e.target.files?.[0] ?? null)
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  assets.csv (optional)
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) => setAssetsCsv(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  docs.csv / articles.csv (optional)
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) => setDocsCsv(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  passwords.csv (optional)
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) =>
                      setPasswordsCsv(e.target.files?.[0] ?? null)
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-200"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  Duplicate / Slug Conflict Strategy:
                  <select
                    value={conflictStrategy}
                    onChange={(e) =>
                      setConflictStrategy(e.target.value as "skip" | "create")
                    }
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="skip">Skip duplicates</option>
                    <option value="create">Create with suffixed slug</option>
                  </select>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => runImport("dry-run")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Play className="h-4 w-4 text-purple-400" />
                    Dry-Run Preview
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => runImport("commit")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500 disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />
                    {running ? "Importing..." : "Commit Import"}
                  </button>
                </div>
              </div>
            </div>

            {result && (
              <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-purple-300">
                    {result.mode === "dry-run"
                      ? "Dry-Run Preview"
                      : "Import Committed"}
                  </h2>
                  <span className="text-xs text-slate-400">
                    Conflict strategy: {result.conflictStrategy}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-5">
                  {(
                    Object.entries(result.summary) as Array<
                      [string, ImportEntitySummary]
                    >
                  ).map(([key, s]) => (
                    <div
                      key={key}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                    >
                      <div className="font-semibold capitalize text-white">
                        {key}
                      </div>
                      <div className="mt-1 text-slate-400">Total: {s.total}</div>
                      {result.mode === "dry-run" ? (
                        <>
                          <div className="text-emerald-300">
                            Create: {s.toCreate}
                          </div>
                          <div className="text-amber-300">Skip: {s.toSkip}</div>
                        </>
                      ) : (
                        <>
                          <div className="text-emerald-300">
                            Created: {s.created}
                          </div>
                          <div className="text-amber-300">
                            Skipped: {s.skipped}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>

                {result.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <div className="mb-1 font-semibold">
                      Warnings ({result.warnings.length})
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {result.warnings.slice(0, 20).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.errors.length > 0 && (
                  <div className="rounded-lg bg-red-500/15 p-3 text-xs text-red-300">
                    <div className="mb-1 font-semibold">
                      Validation Errors ({result.errors.length})
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {result.errors.slice(0, 20).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      }
    </AppShell>
  );
}
