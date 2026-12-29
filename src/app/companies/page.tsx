"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface CompanySummary {
  id: string;
  name: string;
  slug: string;
  notes: string | null;
  asset_count: number;
  doc_count: number;
  vault_count: number;
  attachment_count: number;
}

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    const res = await fetch("/api/companies", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCompanies(data.companies || []);
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, notes }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to create company");
      return;
    }
    setName("");
    setNotes("");
    setModalOpen(false);
    load();
  }

  return (
    <AppShell>
      {(user) => (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-white">Companies</h1>
              <p className="text-sm text-slate-400">
                Select a client workspace to view assets, docs, credentials, and
                files.
              </p>
            </div>
            {(user.role === "admin" || user.role === "tech") && (
              <button
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-purple-500"
              >
                <Plus className="h-4 w-4" />
                New Company
              </button>
            )}
          </div>

          {loading ? (
            <div className="text-sm text-slate-400">Loading companies...</div>
          ) : companies.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-400">
              No active companies yet. Create your first client workspace above.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {companies.map((c) => (
                <Link
                  key={c.id}
                  href={`/companies/${c.slug}`}
                  className="group rounded-xl border border-slate-800 bg-slate-900 p-5 transition hover:border-purple-500/60"
                >
                  <div className="flex items-center gap-2.5">
                    <Building2 className="h-5 w-5 text-purple-400" />
                    <h2 className="text-lg font-semibold text-white group-hover:text-purple-300">
                      {c.name}
                    </h2>
                  </div>
                  {c.notes && (
                    <p className="mt-2 line-clamp-2 text-xs text-slate-400">
                      {c.notes}
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2 text-xs text-slate-300">
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {c.asset_count} assets
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {c.doc_count} docs
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {c.vault_count} vault
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {c.attachment_count} files
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {modalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
              <form
                onSubmit={handleCreate}
                className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-6"
              >
                <h2 className="text-lg font-semibold text-white">
                  Create Company Workspace
                </h2>
                {error && (
                  <div className="rounded bg-red-500/15 px-3 py-2 text-xs text-red-300">
                    {error}
                  </div>
                )}
                <label className="block text-xs text-slate-300">
                  Company Name *
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    placeholder="ABC Corp"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  Notes
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                  >
                    Create
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
