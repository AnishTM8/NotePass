"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Bot, ExternalLink, Send } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface Citation {
  type: "doc" | "asset" | "vault_metadata";
  id: string;
  title: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  snippet?: string;
}

interface CompanyOption {
  id: string;
  name: string;
  slug: string;
}

export default function AiAssistantPage() {
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    answer: string;
    citations: Citation[];
    companies: CompanyOption[];
  } | null>(null);

  useEffect(() => {
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { companies: [] }))
      .then((d) => setCompanies(d.companies || []))
      .catch(() => {});
  }, []);

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          companyId: companyId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "AI request failed");
        return;
      }
      setResult(data);
    } catch {
      setError("Failed to reach AI endpoint");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell>
      {() => (
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-semibold text-white">
                <Bot className="h-6 w-6 text-purple-400" />
                Air-Gapped AI Assistant
              </h1>
              <p className="text-xs text-slate-400">
                Powered by local Ollama (nomic-embed-text + qwen3.5:4b) via
                restricted `notepass_ai_reader` role. Never accesses decrypted
                secrets or personal vaults.
              </p>
            </div>
          </div>

          <form
            onSubmit={handleAsk}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4"
          >
            <div className="flex flex-wrap gap-3">
              <select
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
              >
                <option value="">All Active Companies</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                required
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about documentation, IPs, network topology, or which vault entry to open..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500"
              />
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {loading ? "Thinking..." : "Ask"}
              </button>
            </div>
          </form>

          {error && (
            <div className="rounded-xl bg-red-500/15 p-4 text-sm text-red-300">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-purple-400">
                    AI Answer
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {result.companies.map((c) => (
                      <Link
                        key={c.id}
                        href={`/companies/${c.slug}`}
                        className="inline-flex items-center gap-1 rounded-md bg-purple-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-purple-500"
                      >
                        View entire company workspace ({c.name})
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    ))}
                  </div>
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-100">
                  {result.answer}
                </div>
              </div>

              {result.citations.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Citations ({result.citations.length})
                  </h2>
                  <div className="space-y-2">
                    {result.citations.map((cit, idx) => (
                      <div
                        key={`${cit.type}-${cit.id}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-purple-300">
                              {cit.type}
                            </span>
                            <span className="text-sm font-medium text-white">
                              {cit.title}
                            </span>
                            <span className="text-xs text-slate-400">
                              ({cit.companyName})
                            </span>
                          </div>
                          {cit.snippet && (
                            <p className="mt-1 truncate text-xs text-slate-400">
                              {cit.snippet}
                            </p>
                          )}
                        </div>
                        <Link
                          href={`/companies/${cit.companySlug}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-purple-500/40 px-2.5 py-1 text-xs font-medium text-purple-300 hover:bg-purple-500/10"
                        >
                          View entire company workspace
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
