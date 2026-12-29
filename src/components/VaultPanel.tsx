"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  Search,
  User,
  X,
} from "lucide-react";
import { generateTotpCode, type TotpResult } from "@/lib/totp";

export interface VaultMetadataItem {
  id: string;
  title: string;
  username_hint: string | null;
  url: string | null;
  tags: string[];
  min_role?: "readonly" | "tech" | "admin";
  has_otp?: boolean;
  updated_at: string;
}

interface RevealedSecret {
  password: string;
  otpSecret: string;
  notes: string;
}

export function VaultPanel({
  scope,
  companySlug,
  items,
  canEdit,
  highlightId,
  showSearch,
  onChanged,
}: {
  scope: "company" | "personal";
  companySlug?: string;
  items: VaultMetadataItem[];
  canEdit: boolean;
  highlightId?: string;
  showSearch?: boolean;
  onChanged: () => void;
}) {
  const isSearchEnabled = showSearch ?? scope === "personal";
  const [searchQuery, setSearchQuery] = useState("");

  const [revealed, setRevealed] = useState<Record<string, RevealedSecret>>({});
  const [totpById, setTotpById] = useState<Record<string, TotpResult | null>>(
    {}
  );
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingEditSecret, setLoadingEditSecret] = useState(false);

  const [title, setTitle] = useState("");
  const [usernameHint, setUsernameHint] = useState("");
  const [url, setUrl] = useState("");
  const [minRole, setMinRole] = useState<"readonly" | "tech" | "admin">(
    "tech"
  );
  const [password, setPassword] = useState("");
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [hasExistingOtp, setHasExistingOtp] = useState(false);
  const [changeOtp, setChangeOtp] = useState(false);
  const [removeOtp, setRemoveOtp] = useState(false);
  const [otpSecret, setOtpSecret] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    if (!isSearchEnabled) return items;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;

    return items.filter((item) => {
      const inTitle = item.title.toLowerCase().includes(q);
      const inUser = item.username_hint?.toLowerCase().includes(q) ?? false;
      const inUrl = item.url?.toLowerCase().includes(q) ?? false;
      const inTags = item.tags?.some((t) => t.toLowerCase().includes(q)) ?? false;
      return inTitle || inUser || inUrl || inTags;
    });
  }, [items, isSearchEnabled, searchQuery]);

  useEffect(() => {
    if (!highlightId) return;
    const el = document.getElementById(`vault-${highlightId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightId, filteredItems]);

  useEffect(() => {
    const entries = Object.entries(revealed).filter(([, sec]) =>
      Boolean(sec.otpSecret)
    );
    if (entries.length === 0) return;

    let cancelled = false;

    const refreshCodes = async () => {
      const next: Record<string, TotpResult | null> = {};
      await Promise.all(
        entries.map(async ([id, sec]) => {
          next[id] = await generateTotpCode(sec.otpSecret);
        })
      );
      if (!cancelled) {
        setTotpById(next);
      }
    };

    refreshCodes();
    const timer = window.setInterval(refreshCodes, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [revealed]);

  function openCreate() {
    setEditingId(null);
    setTitle("");
    setUsernameHint("");
    setUrl("");
    setMinRole("tech");
    setPassword("");
    setShowEditPassword(false);
    setHasExistingOtp(false);
    setChangeOtp(true);
    setRemoveOtp(false);
    setOtpSecret("");
    setNotes("");
    setError(null);
    setModalOpen(true);
  }

  async function openEdit(item: VaultMetadataItem) {
    setEditingId(item.id);
    setTitle(item.title);
    setUsernameHint(item.username_hint ?? "");
    setUrl(item.url ?? "");
    setMinRole(item.min_role ?? "tech");
    setPassword("");
    setShowEditPassword(false);
    setHasExistingOtp(Boolean(item.has_otp));
    setChangeOtp(false);
    setRemoveOtp(false);
    setOtpSecret("");
    setNotes("");
    setError(null);
    setModalOpen(true);

    const cached = revealed[item.id];
    if (cached) {
      setPassword(cached.password);
      setNotes(cached.notes);
      setHasExistingOtp(Boolean(cached.otpSecret) || Boolean(item.has_otp));
      return;
    }

    setLoadingEditSecret(true);
    try {
      const res = await fetch(`/api/vault/${item.id}/reveal`, {
        method: "POST",
      });
      if (res.ok) {
        const data = (await res.json()) as RevealedSecret;
        setPassword(data.password ?? "");
        setNotes(data.notes ?? "");
        setHasExistingOtp(Boolean(data.otpSecret) || Boolean(item.has_otp));
      }
    } finally {
      setLoadingEditSecret(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const endpoint = editingId
        ? `/api/vault/${editingId}`
        : scope === "personal"
          ? "/api/vault/personal"
          : `/api/companies/${companySlug}/vault`;
      const method = editingId ? "PATCH" : "POST";

      const payload: Record<string, unknown> = {
        title,
        usernameHint: usernameHint || null,
        url: url || null,
        ...(scope === "company" ? { minRole } : {}),
      };

      if (!editingId) {
        payload.password = password;
        payload.otpSecret = otpSecret.trim() || null;
        payload.notes = notes || null;
      } else {
        if (password.length > 0) {
          payload.password = password;
        }
        payload.notes = notes;
        const trimmedOtp = otpSecret.trim();
        if (removeOtp) {
          payload.otpSecret = null;
        } else if (trimmedOtp.length > 0) {
          payload.otpSecret = trimmedOtp;
        } else if (changeOtp && !hasExistingOtp) {
          payload.otpSecret = null;
        }
      }

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save credential");
        return;
      }

      if (editingId) {
        setRevealed((prev) => {
          const next = { ...prev };
          delete next[editingId];
          return next;
        });
        setTotpById((prev) => {
          const next = { ...prev };
          delete next[editingId];
          return next;
        });
      }
      setModalOpen(false);
      onChanged();
    } catch {
      setError("Network error while saving credential");
    } finally {
      setSaving(false);
    }
  }

  async function handleReveal(id: string) {
    if (revealed[id]) {
      const next = { ...revealed };
      delete next[id];
      setRevealed(next);
      return;
    }

    const res = await fetch(`/api/vault/${id}/reveal`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || "Unable to reveal secret");
      return;
    }
    setRevealed((prev) => ({ ...prev, [id]: data }));
  }

  function showCopied(label: string) {
    setCopiedMsg(label);
    setTimeout(() => setCopiedMsg(null), 2000);
  }

  async function handleCopy(
    id: string,
    field: "password" | "username" | "otpSecret" | "notes",
    value: string,
    label?: string
  ) {
    await navigator.clipboard.writeText(value);
    await fetch(`/api/vault/${id}/copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field }),
    });
    showCopied(label ?? `Copied ${field === "otpSecret" ? "OTP" : field}`);
  }

  async function handleQuickCopySecret(
    id: string,
    field: "password" | "otpSecret"
  ) {
    const res = await fetch(`/api/vault/${id}/copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field, returnValue: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || `Unable to copy ${field}`);
      return;
    }
    if (!data.value) {
      alert(`No ${field === "otpSecret" ? "OTP" : "password"} stored.`);
      return;
    }

    if (field === "otpSecret") {
      const totp = await generateTotpCode(data.value);
      if (!totp) {
        alert("Stored TOTP secret is invalid.");
        return;
      }
      await navigator.clipboard.writeText(totp.code);
      showCopied(`Copied OTP (${totp.secondsRemaining}s)`);
      return;
    }

    await navigator.clipboard.writeText(data.value);
    showCopied("Copied password");
  }

  async function handleArchive(id: string) {
    if (!confirm("Archive this credential?")) return;
    const res = await fetch("/api/archive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetType: "credential", id }),
    });
    if (res.ok) onChanged();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {scope === "personal" ? "Personal Vault" : "Passwords"}
          </h2>
          <p className="text-xs text-slate-400">
            AES-256-GCM encrypted. Human-form only — never exposed to AI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isSearchEnabled && (
            <div className="relative w-64 sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearchQuery("");
                }}
                placeholder="Search personal vault..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-9 pr-8 text-sm text-white placeholder:text-slate-500 focus:border-purple-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  aria-label="Clear personal vault search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

          {copiedMsg && (
            <span className="rounded bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300">
              {copiedMsg}
            </span>
          )}
          {canEdit && (
            <button
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              <Plus className="h-4 w-4" />
              Add Credential
            </button>
          )}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          {searchQuery.trim()
            ? `No credentials matching "${searchQuery.trim()}".`
            : "No credentials stored yet."}
        </div>
      ) : (
        <div className="grid gap-3">
          {filteredItems.map((item) => {
            const secret = revealed[item.id];
            const showOtpQuickCopy = Boolean(item.has_otp || secret?.otpSecret);
            const totp = totpById[item.id];

            return (
              <div
                key={item.id}
                id={`vault-${item.id}`}
                className={`rounded-xl border bg-slate-900 p-4 ${
                  highlightId === item.id
                    ? "border-purple-500 ring-1 ring-purple-500/60"
                    : "border-slate-800"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-white">
                        {item.title}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase text-purple-300">
                        {scope === "personal"
                          ? "personal"
                          : `min: ${item.min_role ?? "tech"}`}
                      </span>
                      <div className="inline-flex items-center gap-2 pl-1">
                        {item.username_hint && (
                          <button
                            onClick={() =>
                              handleCopy(item.id, "username", item.username_hint!)
                            }
                            className="rounded-md border border-slate-700 p-2 text-slate-300 hover:border-purple-500/60 hover:bg-slate-800 hover:text-purple-300"
                            title={`Copy username (${item.username_hint})`}
                          >
                            <User className="h-[18px] w-[18px]" />
                          </button>
                        )}
                        <button
                          onClick={() =>
                            handleQuickCopySecret(item.id, "password")
                          }
                          className="rounded-md border border-slate-700 p-2 text-slate-300 hover:border-purple-500/60 hover:bg-slate-800 hover:text-purple-300"
                          title="Copy password (without revealing)"
                        >
                          <KeyRound className="h-[18px] w-[18px]" />
                        </button>
                        {showOtpQuickCopy && (
                          <button
                            onClick={() =>
                              handleQuickCopySecret(item.id, "otpSecret")
                            }
                            className="rounded-md border border-slate-700 p-2 text-amber-400 hover:border-amber-500/60 hover:bg-slate-800"
                            title="Copy 6-digit OTP code (without revealing)"
                          >
                            <Clock className="h-[18px] w-[18px]" />
                          </button>
                        )}
                      </div>
                    </div>
                    {item.url && (
                      <div className="text-xs">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-purple-400 underline hover:text-purple-300"
                        >
                          {item.url}
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => handleReveal(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      {secret ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" /> Hide
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" /> Reveal
                        </>
                      )}
                    </button>
                    {canEdit && (
                      <>
                        <button
                          onClick={() => openEdit(item)}
                          className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleArchive(item.id)}
                          className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
                          title="Archive"
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {secret && (
                  <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
                    <div
                      className={`grid gap-3 ${
                        secret.otpSecret ? "sm:grid-cols-2" : "grid-cols-1"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="text-[11px] uppercase tracking-wide text-slate-400">
                            Username
                          </div>
                          <div className="truncate font-mono text-sm text-slate-100">
                            {item.username_hint || "—"}
                          </div>
                        </div>
                        {item.username_hint && (
                          <button
                            onClick={() =>
                              handleCopy(item.id, "username", item.username_hint!)
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Copy
                          </button>
                        )}
                      </div>

                      {secret.otpSecret && (
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-slate-400">
                              <span>OTP Code</span>
                              {totp && (
                                <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                                  {totp.secondsRemaining}s
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono text-lg font-semibold tracking-widest text-amber-300">
                              {totp ? totp.code : "------"}
                            </div>
                          </div>
                          {totp && (
                            <button
                              onClick={() =>
                                handleCopy(
                                  item.id,
                                  "otpSecret",
                                  totp.code,
                                  "Copied OTP"
                                )
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-500/20 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/30"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              Copy OTP
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[11px] uppercase tracking-wide text-slate-400">
                          Password
                        </div>
                        <div className="truncate font-mono text-sm text-emerald-300">
                          {secret.password}
                        </div>
                      </div>
                      <button
                        onClick={() =>
                          handleCopy(item.id, "password", secret.password)
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-purple-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-purple-500"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </button>
                    </div>

                    {secret.notes && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-[11px] uppercase tracking-wide text-slate-400">
                            Notes
                          </span>
                          <button
                            onClick={() =>
                              handleCopy(item.id, "notes", secret.notes)
                            }
                            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-sm text-slate-200">
                          {secret.notes}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSave}
            autoComplete="off"
            className="w-full max-w-lg space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
          >
            <h3 className="text-lg font-semibold text-white">
              {editingId ? "Edit Credential" : "New Credential"}
            </h3>

            {error && (
              <div className="rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}

            <div className="grid gap-3">
              <label className="text-xs text-slate-300">
                Title *
                <input
                  required
                  name="np_cred_title"
                  autoComplete="off"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  placeholder="Microsoft 365 Global Admin"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-slate-300">
                  Username Hint
                  <input
                    name="np_cred_user"
                    autoComplete="off"
                    readOnly
                    onFocus={(e) => {
                      e.currentTarget.readOnly = false;
                    }}
                    value={usernameHint}
                    onChange={(e) => setUsernameHint(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    placeholder="admin@abccorp.com"
                  />
                </label>
                <label className="text-xs text-slate-300">
                  URL
                  <input
                    name="np_cred_url"
                    autoComplete="off"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    placeholder="https://admin.microsoft.com"
                  />
                </label>
              </div>
              {scope === "company" && (
                <label className="text-xs text-slate-300">
                  Minimum Role to Reveal
                  <select
                    value={minRole}
                    onChange={(e) =>
                      setMinRole(
                        e.target.value as "readonly" | "tech" | "admin"
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="readonly">readonly</option>
                    <option value="tech">tech</option>
                    <option value="admin">admin</option>
                  </select>
                </label>
              )}
              <div className="text-xs text-slate-300">
                <div className="flex items-center justify-between">
                  <span>
                    Password *{" "}
                    {loadingEditSecret && (
                      <span className="text-slate-400">(loading...)</span>
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowEditPassword((v) => !v)}
                      className="text-purple-400 hover:text-purple-300"
                    >
                      {showEditPassword ? "Hide" : "Show"}
                    </button>
                    {password && (
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(password);
                          showCopied("Copied password");
                        }}
                        className="text-purple-400 hover:text-purple-300"
                      >
                        Copy
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type={showEditPassword ? "text" : "password"}
                  name="np_cred_secret"
                  autoComplete="new-password"
                  readOnly
                  onFocus={(e) => {
                    e.currentTarget.readOnly = false;
                  }}
                  required={!editingId}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-300">
                    OTP / TOTP Secret
                  </span>
                  {editingId && hasExistingOtp && !changeOtp && !removeOtp && (
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                        Configured (encrypted)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setChangeOtp(true);
                          setRemoveOtp(false);
                        }}
                        className="rounded border border-slate-700 px-2 py-0.5 text-purple-300 hover:bg-slate-800"
                      >
                        Change TOTP
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRemoveOtp(true);
                          setChangeOtp(false);
                          setOtpSecret("");
                        }}
                        className="rounded border border-slate-700 px-2 py-0.5 text-red-300 hover:bg-slate-800"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                {removeOtp ? (
                  <div className="flex items-center justify-between text-xs text-red-300">
                    <span>TOTP secret will be removed on save.</span>
                    <button
                      type="button"
                      onClick={() => setRemoveOtp(false)}
                      className="text-purple-300 underline"
                    >
                      Undo
                    </button>
                  </div>
                ) : !editingId || !hasExistingOtp || changeOtp ? (
                  <div className="space-y-1">
                    <input
                      name="np_cred_totp"
                      autoComplete="off"
                      readOnly
                      onFocus={(e) => {
                        e.currentTarget.readOnly = false;
                      }}
                      value={otpSecret}
                      onChange={(e) => setOtpSecret(e.target.value)}
                      placeholder={
                        hasExistingOtp
                          ? "Enter new Base32 TOTP secret to replace existing"
                          : "Optional Base32 TOTP secret"
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-white"
                    />
                    {editingId && hasExistingOtp && changeOtp && (
                      <button
                        type="button"
                        onClick={() => {
                          setChangeOtp(false);
                          setOtpSecret("");
                        }}
                        className="text-xs text-slate-400 underline"
                      >
                        Keep existing TOTP secret
                      </button>
                    )}
                  </div>
                ) : null}
              </div>

              <label className="text-xs text-slate-300">
                Encrypted Notes (optional)
                <textarea
                  rows={3}
                  name="np_cred_notes"
                  autoComplete="off"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500 disabled:opacity-50"
              >
                {saving ? "Encrypting..." : "Save Credential"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}