"use client";

import React, { useState } from "react";
import {
  Archive,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
} from "lucide-react";

export interface VaultMetadataItem {
  id: string;
  title: string;
  username_hint: string | null;
  url: string | null;
  tags: string[];
  min_role?: "readonly" | "tech" | "admin";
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
  onChanged,
}: {
  scope: "company" | "personal";
  companySlug?: string;
  items: VaultMetadataItem[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [revealed, setRevealed] = useState<Record<string, RevealedSecret>>({});
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [usernameHint, setUsernameHint] = useState("");
  const [url, setUrl] = useState("");
  const [minRole, setMinRole] = useState<"readonly" | "tech" | "admin">(
    "tech"
  );
  const [password, setPassword] = useState("");
  const [otpSecret, setOtpSecret] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openCreate() {
    setEditingId(null);
    setTitle("");
    setUsernameHint("");
    setUrl("");
    setMinRole("tech");
    setPassword("");
    setOtpSecret("");
    setNotes("");
    setError(null);
    setModalOpen(true);
  }

  function openEdit(item: VaultMetadataItem) {
    setEditingId(item.id);
    setTitle(item.title);
    setUsernameHint(item.username_hint ?? "");
    setUrl(item.url ?? "");
    setMinRole(item.min_role ?? "tech");
    setPassword("");
    setOtpSecret("");
    setNotes("");
    setError(null);
    setModalOpen(true);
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

      if (!editingId || password.length > 0) {
        payload.password = password;
        payload.otpSecret = otpSecret || null;
        payload.notes = notes || null;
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

  async function handleCopy(
    id: string,
    field: "password" | "username" | "otpSecret" | "notes",
    value: string
  ) {
    await navigator.clipboard.writeText(value);
    await fetch(`/api/vault/${id}/copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field }),
    });
    setCopiedMsg(`Copied ${field}`);
    setTimeout(() => setCopiedMsg(null), 2000);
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
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {scope === "personal" ? "Personal Vault" : "Company Vault"}
          </h2>
          <p className="text-xs text-slate-400">
            AES-256-GCM encrypted. Human-form only — never exposed to AI.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {copiedMsg && (
            <span className="rounded bg-emerald-500/20 px-2.5 py-1 text-xs text-emerald-300">
              {copiedMsg}
            </span>
          )}
          {canEdit && (
            <button
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500"
            >
              <Plus className="h-4 w-4" />
              Add Credential
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          No credentials stored yet.
        </div>
      ) : (
        <div className="grid gap-3">
          {items.map((item) => {
            const secret = revealed[item.id];
            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-900 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-amber-400" />
                      <span className="font-medium text-white">
                        {item.title}
                      </span>
                      {scope === "company" && item.min_role && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                          min: {item.min_role}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                      {item.username_hint && (
                        <span className="inline-flex items-center gap-1">
                          User: <code className="text-slate-200">{item.username_hint}</code>
                          <button
                            onClick={() =>
                              handleCopy(item.id, "username", item.username_hint!)
                            }
                            className="text-sky-400 hover:text-sky-300"
                            title="Copy username"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </span>
                      )}
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-400 underline hover:text-sky-300"
                        >
                          {item.url}
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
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
                  <div className="mt-3 space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Password:</span>
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-emerald-300">
                          {secret.password}
                        </code>
                        <button
                          onClick={() =>
                            handleCopy(item.id, "password", secret.password)
                          }
                          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                        >
                          Copy
                        </button>
                      </div>
                    </div>
                    {secret.otpSecret && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">OTP Secret:</span>
                        <div className="flex items-center gap-2">
                          <code className="font-mono text-amber-300">
                            {secret.otpSecret}
                          </code>
                          <button
                            onClick={() =>
                              handleCopy(
                                item.id,
                                "otpSecret",
                                secret.otpSecret
                              )
                            }
                            className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                          >
                            Copy
                          </button>
                        </div>
                      </div>
                    )}
                    {secret.notes && (
                      <div>
                        <span className="text-slate-400">Notes:</span>
                        <pre className="mt-1 whitespace-pre-wrap font-sans text-slate-200">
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
                    value={usernameHint}
                    onChange={(e) => setUsernameHint(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    placeholder="admin@abccorp.com"
                  />
                </label>
                <label className="text-xs text-slate-300">
                  URL
                  <input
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
              <label className="text-xs text-slate-300">
                Password {editingId ? "(leave blank to keep existing)" : "*"}
                <input
                  type="password"
                  required={!editingId}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="text-xs text-slate-300">
                OTP / TOTP Secret (optional)
                <input
                  value={otpSecret}
                  onChange={(e) => setOtpSecret(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="text-xs text-slate-300">
                Encrypted Notes (optional)
                <textarea
                  rows={3}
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
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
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
