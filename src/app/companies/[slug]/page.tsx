"use client";

import React, { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Archive,
  Download,
  FileText,
  HardDrive,
  KeyRound,
  Paperclip,
  Plus,
  RotateCcw,
  Save,
  Search,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { VaultMetadataItem, VaultPanel } from "@/components/VaultPanel";

type TabKey =
  | "overview"
  | "assets"
  | "docs"
  | "vault"
  | "attachments"
  | "archives";

type LocalSearchType = "doc" | "vault" | "asset" | "attachment";

interface LocalSearchResult {
  id: string;
  type: LocalSearchType;
  title: string;
  subtitle: string;
  tab: TabKey;
}

const LOCAL_BADGE_STYLES: Record<LocalSearchType, string> = {
  doc: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  vault: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  asset: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  attachment: "bg-purple-500/15 text-purple-300 border-purple-500/30",
};

interface CompanyWorkspaceData {
  company: {
    id: string;
    name: string;
    slug: string;
    notes: string | null;
    is_archived: boolean;
  };
  assets: Array<{
    id: string;
    name: string;
    asset_type: string;
    hostname: string | null;
    ip_address: string | null;
    vlan: string | null;
    location: string | null;
    is_archived: boolean;
  }>;
  docs: Array<{
    id: string;
    title: string;
    slug: string;
    folder_path: string;
    content_md: string;
    is_archived: boolean;
    updated_at: string;
  }>;
  vault: Array<VaultMetadataItem & { is_archived: boolean }>;
  attachments: Array<{
    id: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    is_archived: boolean;
    created_at: string;
  }>;
}

const VALID_TABS: TabKey[] = [
  "overview",
  "assets",
  "docs",
  "vault",
  "attachments",
  "archives",
];

export default function CompanyWorkspacePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabKey>("overview");
  const [data, setData] = useState<CompanyWorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);

  const [companyQuery, setCompanyQuery] = useState("");
  const [companySearchOpen, setCompanySearchOpen] = useState(false);
  const companySearchRef = useRef<HTMLDivElement>(null);

  const [notesDraft, setNotesDraft] = useState("");
  const [assetForm, setAssetForm] = useState({
    name: "",
    assetType: "server",
    hostname: "",
    ipAddress: "",
    vlan: "",
    location: "",
  });
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [docForm, setDocForm] = useState({
    title: "",
    folderPath: "/",
    contentMd: "",
  });
  const [docStatus, setDocStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/companies/${slug}`, { cache: "no-store" });
    if (res.ok) {
      const payload = (await res.json()) as CompanyWorkspaceData;
      setData(payload);
      setNotesDraft(payload.company.notes ?? "");
    }
    setLoading(false);
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!data) return;

    const requestedTab = searchParams.get("tab") as TabKey | null;
    const docId = searchParams.get("docId");
    const assetId = searchParams.get("assetId");

    if (requestedTab && VALID_TABS.includes(requestedTab)) {
      setTab(requestedTab);
    }

    if (docId) {
      const matchedDoc = data.docs.find((d) => d.id === docId);
      if (matchedDoc) {
        setTab("docs");
        setSelectedDocId(matchedDoc.id);
        setDocForm({
          title: matchedDoc.title,
          folderPath: matchedDoc.folder_path || "/",
          contentMd: matchedDoc.content_md,
        });
        setDocStatus(null);
      }
    }

    if (assetId) {
      const el = document.getElementById(`asset-${assetId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [data, searchParams]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (
        companySearchRef.current &&
        !companySearchRef.current.contains(e.target as Node)
      ) {
        setCompanySearchOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setCompanySearchOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const companySearchResults = useMemo<LocalSearchResult[]>(() => {
    if (!data) return [];
    const q = companyQuery.trim().toLowerCase();
    if (!q) return [];

    const out: LocalSearchResult[] = [];

    for (const d of data.docs) {
      if (d.is_archived) continue;
      if (
        d.title.toLowerCase().includes(q) ||
        d.content_md.toLowerCase().includes(q)
      ) {
        out.push({
          id: d.id,
          type: "doc",
          title: d.title,
          subtitle: d.content_md.slice(0, 90).replace(/\s+/g, " ") || "Doc",
          tab: "docs",
        });
      }
    }

    for (const v of data.vault) {
      if (v.is_archived) continue;
      if (
        v.title.toLowerCase().includes(q) ||
        (v.username_hint && v.username_hint.toLowerCase().includes(q)) ||
        (v.url && v.url.toLowerCase().includes(q))
      ) {
        out.push({
          id: v.id,
          type: "vault",
          title: v.title,
          subtitle: v.username_hint || v.url || "Credential",
          tab: "vault",
        });
      }
    }

    for (const a of data.assets) {
      if (a.is_archived) continue;
      if (
        a.name.toLowerCase().includes(q) ||
        a.asset_type.toLowerCase().includes(q) ||
        (a.hostname && a.hostname.toLowerCase().includes(q)) ||
        (a.ip_address && a.ip_address.toLowerCase().includes(q)) ||
        (a.location && a.location.toLowerCase().includes(q))
      ) {
        out.push({
          id: a.id,
          type: "asset",
          title: a.name,
          subtitle:
            [a.asset_type, a.ip_address || a.hostname, a.location]
              .filter(Boolean)
              .join(" • ") || "Asset",
          tab: "assets",
        });
      }
    }

    for (const f of data.attachments) {
      if (f.is_archived) continue;
      if (
        f.file_name.toLowerCase().includes(q) ||
        f.mime_type.toLowerCase().includes(q)
      ) {
        out.push({
          id: f.id,
          type: "attachment",
          title: f.file_name,
          subtitle: f.mime_type,
          tab: "attachments",
        });
      }
    }

    return out.slice(0, 12);
  }, [data, companyQuery]);

  async function saveOverview() {
    await fetch(`/api/companies/${slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: notesDraft }),
    });
    load();
  }

  async function createAsset(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/companies/${slug}/assets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(assetForm),
    });
    if (res.ok) {
      setAssetForm({
        name: "",
        assetType: "server",
        hostname: "",
        ipAddress: "",
        vlan: "",
        location: "",
      });
      load();
    }
  }

  async function saveDoc(e: React.FormEvent) {
    e.preventDefault();
    setDocStatus("Saving & embedding...");
    const endpoint = selectedDocId
      ? `/api/docs/${selectedDocId}`
      : `/api/companies/${slug}/docs`;
    const method = selectedDocId ? "PATCH" : "POST";

    const res = await fetch(endpoint, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: docForm.title,
        folderPath: docForm.folderPath || "/",
        contentMd: docForm.contentMd,
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setDocStatus(
        d.indexing?.skipped
          ? "Saved (embedding skipped)"
          : `Saved & indexed ${d.indexing?.indexedChunks ?? 0} chunks`
      );
      if (!selectedDocId && d.doc?.id) setSelectedDocId(d.doc.id);
      load();
    } else {
      setDocStatus(d.error || "Save failed");
    }
  }

  async function uploadFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/companies/${slug}/attachments`, {
      method: "POST",
      body: fd,
    });
    setUploading(false);
    e.target.value = "";
    if (res.ok) load();
    else {
      const d = await res.json();
      alert(d.error || "Upload failed");
    }
  }

  async function archiveItem(
    targetType: "company" | "asset" | "doc" | "credential" | "attachment",
    id: string
  ) {
    const res = await fetch("/api/archive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetType, id }),
    });
    if (res.ok) load();
  }

  async function restoreItem(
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

  const highlightVaultId = searchParams.get("vaultId") || undefined;
  const highlightAssetId = searchParams.get("assetId") || undefined;

  return (
    <AppShell>
      {(user) => {
        const canEdit = user.role === "admin" || user.role === "tech";
        if (loading) {
          return (
            <div className="text-sm text-slate-400">Loading workspace...</div>
          );
        }
        if (!data) {
          return (
            <div className="text-sm text-red-300">Company not found.</div>
          );
        }

        const activeAssets = data.assets.filter((a) => !a.is_archived);
        const activeDocs = data.docs.filter((d) => !d.is_archived);
        const activeVault = data.vault.filter((v) => !v.is_archived);
        const activeFiles = data.attachments.filter((f) => !f.is_archived);

        const archivedCount =
          data.assets.filter((a) => a.is_archived).length +
          data.docs.filter((d) => d.is_archived).length +
          data.vault.filter((v) => v.is_archived).length +
          data.attachments.filter((f) => f.is_archived).length;

        const tabs: Array<{
          key: TabKey;
          label: string;
          icon: React.ReactNode;
        }> = [
          { key: "overview", label: "Overview", icon: null },
          {
            key: "assets",
            label: `Assets (${activeAssets.length})`,
            icon: <HardDrive className="h-4 w-4" />,
          },
          {
            key: "docs",
            label: `Docs (${activeDocs.length})`,
            icon: <FileText className="h-4 w-4" />,
          },
          {
            key: "vault",
            label: `Passwords (${activeVault.length})`,
            icon: <KeyRound className="h-4 w-4" />,
          },
          {
            key: "attachments",
            label: `Attachments (${activeFiles.length})`,
            icon: <Paperclip className="h-4 w-4" />,
          },
          {
            key: "archives",
            label: `Archives (${archivedCount})`,
            icon: <Archive className="h-4 w-4" />,
          },
        ];

        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 shrink-0">
                <h1 className="truncate text-2xl font-semibold text-white">
                  {data.company.name}
                </h1>
                {data.company.is_archived && (
                  <p className="text-xs text-amber-300">(Archived)</p>
                )}
              </div>

              <div ref={companySearchRef} className="relative w-full max-w-xl">
                <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 focus-within:border-purple-500">
                  <Search className="h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    type="search"
                    value={companyQuery}
                    onFocus={() => setCompanySearchOpen(true)}
                    onChange={(e) => {
                      setCompanyQuery(e.target.value);
                      setCompanySearchOpen(true);
                    }}
                    placeholder={`Search ${data.company.name}...`}
                    className="w-full min-w-0 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
                  />
                  {companyQuery && (
                    <button
                      type="button"
                      onClick={() => setCompanyQuery("")}
                      className="text-slate-400 hover:text-white"
                      aria-label="Clear company search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {companySearchOpen && companyQuery.trim().length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-50 mt-2 rounded-xl border border-slate-700 bg-slate-900 p-2 shadow-2xl">
                    {companySearchResults.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-slate-400">
                        No matches in {data.company.name}.
                      </div>
                    ) : (
                      <ul className="max-h-96 divide-y divide-slate-800/80 overflow-y-auto">
                        {companySearchResults.map((item) => (
                          <li key={`${item.type}-${item.id}`}>
                            <button
                              type="button"
                              onClick={() => {
                                setTab(item.tab);
                                setCompanySearchOpen(false);
                                if (item.type === "doc") {
                                  const doc = data.docs.find(
                                    (d) => d.id === item.id
                                  );
                                  if (doc) {
                                    setSelectedDocId(doc.id);
                                    setDocForm({
                                      title: doc.title,
                                      folderPath: doc.folder_path || "/",
                                      contentMd: doc.content_md,
                                    });
                                    setDocStatus(null);
                                  }
                                }
                              }}
                              className="flex w-full flex-col rounded-lg px-3 py-2.5 text-left hover:bg-slate-800/80"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    LOCAL_BADGE_STYLES[item.type]
                                  }`}
                                >
                                  {item.type}
                                </span>
                                <span className="truncate text-sm font-medium text-white">
                                  {item.title}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-xs text-slate-400">
                                {item.subtitle}
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 justify-end">
                {canEdit && !data.company.is_archived && (
                  <button
                    onClick={() => archiveItem("company", data.company.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-amber-500/50 hover:text-amber-300"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Archive Company
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-6 md:flex-row">
              <aside className="w-full shrink-0 md:w-56">
                <nav className="sticky top-20 flex flex-row flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-900 p-2 md:flex-col">
                  {tabs.map((t) => (
                    <button
                      key={t.key}
                      onClick={() => setTab(t.key)}
                      className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                        tab === t.key
                          ? "bg-purple-500/15 text-purple-300"
                          : "text-slate-400 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      {t.icon}
                      <span>{t.label}</span>
                    </button>
                  ))}
                </nav>
              </aside>

              <div className="min-w-0 flex-1">
                {tab === "overview" && (
                  <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
                    <h2 className="text-sm font-semibold text-white">
                      Workspace Notes
                    </h2>
                    <textarea
                      rows={6}
                      readOnly={!canEdit}
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100"
                      placeholder="Client overview, primary contacts, SLA notes..."
                    />
                    {canEdit && (
                      <button
                        onClick={saveOverview}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                      >
                        <Save className="h-4 w-4" />
                        Save Notes
                      </button>
                    )}
                  </div>
                )}

                {tab === "assets" && (
                  <div className="space-y-6">
                    {canEdit && (
                      <form
                        onSubmit={createAsset}
                        className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:grid-cols-3"
                      >
                        <input
                          required
                          placeholder="Asset Name (e.g. Core Firewall)"
                          value={assetForm.name}
                          onChange={(e) =>
                            setAssetForm({ ...assetForm, name: e.target.value })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                        <input
                          required
                          placeholder="Type (firewall, server, switch...)"
                          value={assetForm.assetType}
                          onChange={(e) =>
                            setAssetForm({
                              ...assetForm,
                              assetType: e.target.value,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                        <input
                          placeholder="Hostname"
                          value={assetForm.hostname}
                          onChange={(e) =>
                            setAssetForm({
                              ...assetForm,
                              hostname: e.target.value,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                        <input
                          placeholder="IP Address (e.g. 10.10.0.1)"
                          value={assetForm.ipAddress}
                          onChange={(e) =>
                            setAssetForm({
                              ...assetForm,
                              ipAddress: e.target.value,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                        <input
                          placeholder="VLAN / Location"
                          value={assetForm.location}
                          onChange={(e) =>
                            setAssetForm({
                              ...assetForm,
                              location: e.target.value,
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                        >
                          <Plus className="h-4 w-4" />
                          Add Asset
                        </button>
                      </form>
                    )}

                    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 text-slate-400">
                          <tr>
                            <th className="p-3">Name</th>
                            <th className="p-3">Type</th>
                            <th className="p-3">Hostname</th>
                            <th className="p-3">IP</th>
                            <th className="p-3">Location</th>
                            {canEdit && <th className="p-3">Archive</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {activeAssets.map((a) => (
                            <tr
                              key={a.id}
                              id={`asset-${a.id}`}
                              className={
                                highlightAssetId === a.id
                                  ? "bg-purple-500/10"
                                  : ""
                              }
                            >
                              <td className="p-3 font-medium text-white">
                                {a.name}
                              </td>
                              <td className="p-3 text-slate-300">
                                {a.asset_type}
                              </td>
                              <td className="p-3 font-mono text-slate-300">
                                {a.hostname ?? "-"}
                              </td>
                              <td className="p-3 font-mono text-purple-300">
                                {a.ip_address ?? "-"}
                              </td>
                              <td className="p-3 text-slate-300">
                                {a.location ?? "-"}
                              </td>
                              {canEdit && (
                                <td className="p-3">
                                  <button
                                    onClick={() => archiveItem("asset", a.id)}
                                    className="text-slate-400 hover:text-amber-300"
                                  >
                                    <Archive className="h-4 w-4" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {tab === "docs" && (
                  <div className="grid gap-6 lg:grid-cols-3">
                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900 p-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-white">
                          Documents
                        </h3>
                        {canEdit && (
                          <button
                            onClick={() => {
                              setSelectedDocId(null);
                              setDocForm({
                                title: "",
                                folderPath: "/",
                                contentMd: "",
                              });
                              setDocStatus(null);
                            }}
                            className="rounded bg-purple-600 px-2 py-1 text-xs text-white"
                          >
                            New Doc
                          </button>
                        )}
                      </div>
                      <div className="divide-y divide-slate-800">
                        {activeDocs.map((d) => (
                          <div
                            key={d.id}
                            className="flex items-center justify-between py-2"
                          >
                            <button
                              onClick={() => {
                                setSelectedDocId(d.id);
                                setDocForm({
                                  title: d.title,
                                  folderPath: d.folder_path || "/",
                                  contentMd: d.content_md,
                                });
                                setDocStatus(null);
                              }}
                              className={`text-left text-sm ${
                                selectedDocId === d.id
                                  ? "font-semibold text-purple-300"
                                  : "text-slate-300 hover:text-white"
                              }`}
                            >
                              {d.title}
                            </button>
                            {canEdit && (
                              <button
                                onClick={() => archiveItem("doc", d.id)}
                                className="text-slate-500 hover:text-amber-300"
                                title="Archive doc"
                              >
                                <Archive className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <form
                      onSubmit={saveDoc}
                      className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4 lg:col-span-2"
                    >
                      <input
                        required
                        readOnly={!canEdit}
                        placeholder="Document Title"
                        value={docForm.title}
                        onChange={(e) =>
                          setDocForm({ ...docForm, title: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                      />
                      <textarea
                        required
                        readOnly={!canEdit}
                        rows={14}
                        placeholder="Markdown content..."
                        value={docForm.contentMd}
                        onChange={(e) =>
                          setDocForm({ ...docForm, contentMd: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-400">
                          {docStatus ?? ""}
                        </span>
                        {canEdit && (
                          <button
                            type="submit"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                          >
                            <Save className="h-4 w-4" />
                            {selectedDocId ? "Update Doc" : "Create Doc"}
                          </button>
                        )}
                      </div>
                    </form>
                  </div>
                )}

                {tab === "vault" && (
                  <VaultPanel
                    scope="company"
                    companySlug={slug}
                    items={activeVault}
                    canEdit={canEdit}
                    highlightId={highlightVaultId}
                    onChanged={load}
                  />
                )}

                {tab === "attachments" && (
                  <div className="space-y-4">
                    {canEdit && (
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500">
                        <Paperclip className="h-4 w-4" />
                        {uploading
                          ? "Uploading..."
                          : "Upload File (max 25 MB)"}
                        <input
                          type="file"
                          className="hidden"
                          onChange={uploadFile}
                          disabled={uploading}
                        />
                      </label>
                    )}

                    <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900">
                      {activeFiles.length === 0 ? (
                        <div className="p-6 text-sm text-slate-400">
                          No attachments uploaded yet.
                        </div>
                      ) : (
                        activeFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center justify-between p-4"
                          >
                            <div>
                              <div className="text-sm font-medium text-white">
                                {f.file_name}
                              </div>
                              <div className="text-xs text-slate-400">
                                {f.mime_type} •{" "}
                                {(f.size_bytes / 1024).toFixed(1)} KB
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <a
                                href={`/api/attachments/${f.id}/download`}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download
                              </a>
                              {canEdit && (
                                <button
                                  onClick={() => archiveItem("attachment", f.id)}
                                  className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-amber-300"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {tab === "archives" && (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
                    <h2 className="text-sm font-semibold text-white">
                      Company Archives ({archivedCount})
                    </h2>
                    {archivedCount === 0 ? (
                      <p className="text-xs text-slate-400">
                        Nothing archived in this company.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800 text-xs">
                        {data.assets
                          .filter((a) => a.is_archived)
                          .map((a) => (
                            <div
                              key={a.id}
                              className="flex items-center justify-between py-2"
                            >
                              <span>Asset: {a.name}</span>
                              {canEdit && (
                                <button
                                  onClick={() => restoreItem("asset", a.id)}
                                  className="inline-flex items-center gap-1 text-emerald-400"
                                >
                                  <RotateCcw className="h-3 w-3" /> Restore
                                </button>
                              )}
                            </div>
                          ))}
                        {data.docs
                          .filter((d) => d.is_archived)
                          .map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center justify-between py-2"
                            >
                              <span>Doc: {d.title}</span>
                              {canEdit && (
                                <button
                                  onClick={() => restoreItem("doc", d.id)}
                                  className="inline-flex items-center gap-1 text-emerald-400"
                                >
                                  <RotateCcw className="h-3 w-3" /> Restore
                                </button>
                              )}
                            </div>
                          ))}
                        {data.vault
                          .filter((v) => v.is_archived)
                          .map((v) => (
                            <div
                              key={v.id}
                              className="flex items-center justify-between py-2"
                            >
                              <span>Credential: {v.title}</span>
                              {canEdit && (
                                <button
                                  onClick={() => restoreItem("credential", v.id)}
                                  className="inline-flex items-center gap-1 text-emerald-400"
                                >
                                  <RotateCcw className="h-3 w-3" /> Restore
                                </button>
                              )}
                            </div>
                          ))}
                        {data.attachments
                          .filter((f) => f.is_archived)
                          .map((f) => (
                            <div
                              key={f.id}
                              className="flex items-center justify-between py-2"
                            >
                              <span>Attachment: {f.file_name}</span>
                              {canEdit && (
                                <button
                                  onClick={() => restoreItem("attachment", f.id)}
                                  className="inline-flex items-center gap-1 text-emerald-400"
                                >
                                  <RotateCcw className="h-3 w-3" /> Restore
                                </button>
                              )}
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      }}
    </AppShell>
  );
}