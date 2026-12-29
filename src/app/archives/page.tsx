"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface ArchivesPayload {
  companies: Array<{ id: string; name: string; slug: string; archived_at: string }>;
  assets: Array<{ id: string; name: string; asset_type: string; company_name: string; company_slug: string; archived_at: string }>;
  docs: Array<{ id: string; title: string; company_name: string; company_slug: string; archived_at: string }>;
  credentials: Array<{ id: string; title: string; scope: string; company_name: string | null; company_slug: string | null; archived_at: string }>;
  attachments: Array<{ id: string; file_name: string; company_name: string; company_slug: string; archived_at: string }>;
}

export default function ArchivesPage() {
  const [data, setData] = useState<ArchivesPayload | null>(null);

  async function load() {
    const res = await fetch("/api/archives", { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function restore(
    targetType: "company" | "asset" | "doc" | "credential" | "attachment",
    id: string
  ) {
    const res = await fetch("/api/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetType, id }),
    });
    if (res.ok) load();
  }

  return (
    <AppShell>
      {(user) => {
        const canRestore = user.role === "admin" || user.role === "tech";
        return (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-white">Archives</h1>
              <p className="text-sm text-slate-400">
                Soft-deleted items are hidden from active search and AI RAG
                until restored.
              </p>
            </div>

            {!data ? (
              <div className="text-sm text-slate-400">Loading archives...</div>
            ) : (
              <div className="grid gap-6">
                <ArchiveSection
                  title="Companies"
                  items={data.companies.map((c) => ({
                    id: c.id,
                    label: c.name,
                    sub: `/${c.slug}`,
                    companySlug: c.slug,
                    onRestore: canRestore
                      ? () => restore("company", c.id)
                      : undefined,
                  }))}
                />
                <ArchiveSection
                  title="Docs"
                  items={data.docs.map((d) => ({
                    id: d.id,
                    label: d.title,
                    sub: d.company_name,
                    companySlug: d.company_slug,
                    onRestore: canRestore
                      ? () => restore("doc", d.id)
                      : undefined,
                  }))}
                />
                <ArchiveSection
                  title="Assets"
                  items={data.assets.map((a) => ({
                    id: a.id,
                    label: a.name,
                    sub: `${a.company_name} • ${a.asset_type}`,
                    companySlug: a.company_slug,
                    onRestore: canRestore
                      ? () => restore("asset", a.id)
                      : undefined,
                  }))}
                />
                <ArchiveSection
                  title="Credentials"
                  items={data.credentials.map((v) => ({
                    id: v.id,
                    label: v.title,
                    sub:
                      v.scope === "personal"
                        ? "Personal Vault"
                        : `${v.company_name ?? ""} • Company Vault`,
                    companySlug: v.company_slug,
                    onRestore:
                      v.scope === "personal" || canRestore
                        ? () => restore("credential", v.id)
                        : undefined,
                  }))}
                />
                <ArchiveSection
                  title="Attachments"
                  items={data.attachments.map((f) => ({
                    id: f.id,
                    label: f.file_name,
                    sub: f.company_name,
                    companySlug: f.company_slug,
                    onRestore: canRestore
                      ? () => restore("attachment", f.id)
                      : undefined,
                  }))}
                />
              </div>
            )}
          </div>
        );
      }}
    </AppShell>
  );
}

function ArchiveSection({
  title,
  items,
}: {
  title: string;
  items: Array<{
    id: string;
    label: string;
    sub: string;
    companySlug: string | null;
    onRestore?: () => void;
  }>;
}) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-300">
        {title} ({items.length})
      </h2>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500">None archived.</p>
      ) : (
        <div className="divide-y divide-slate-800">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-4 py-2.5"
            >
              <div>
                <div className="text-sm font-medium text-white">
                  {item.label}
                </div>
                <div className="text-xs text-slate-400">{item.sub}</div>
              </div>
              <div className="flex items-center gap-2">
                {item.companySlug && (
                  <Link
                    href={`/companies/${item.companySlug}`}
                    className="rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Workspace
                  </Link>
                )}
                {item.onRestore && (
                  <button
                    onClick={item.onRestore}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restore
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
