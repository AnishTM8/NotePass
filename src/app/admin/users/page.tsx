"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { FileArchive, KeyRound, ShieldOff, UserPlus } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface AdminUser {
  id: string;
  email: string;
  display_name: string;
  role: "admin" | "tech" | "readonly";
  is_active: boolean;
  mfa_required: boolean;
  totp_enabled: boolean;
  created_at: string;
}

interface AuditLog {
  id: number;
  action: string;
  target_type: string;
  target_id: string;
  ip_address: string | null;
  user_email: string | null;
  company_name: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"admin" | "tech" | "readonly">("tech");
  const [password, setPassword] = useState("");
  const [mfaRequired, setMfaRequired] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");
  const [resetStatus, setResetStatus] = useState<string | null>(null);

  async function load() {
    const [uRes, lRes] = await Promise.all([
      fetch("/api/admin/users", { cache: "no-store" }),
      fetch(
        `/api/admin/audit-logs?limit=100${
          actionFilter ? `&action=${encodeURIComponent(actionFilter)}` : ""
        }`,
        { cache: "no-store" }
      ),
    ]);
    if (uRes.ok) {
      const d = await uRes.json();
      setUsers(d.users || []);
    }
    if (lRes.ok) {
      const d = await lRes.json();
      setLogs(d.logs || []);
    }
  }

  useEffect(() => {
    load();
  }, [actionFilter]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        displayName,
        role,
        password,
        mfaRequired,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to invite user");
      return;
    }
    setEmail("");
    setDisplayName("");
    setPassword("");
    load();
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setResetStatus(null);
    const res = await fetch(`/api/admin/users/${resetTarget.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: resetPasswordVal }),
    });
    const d = await res.json();
    if (!res.ok) {
      setResetStatus(d.error || "Password reset failed");
      return;
    }
    setResetTarget(null);
    setResetPasswordVal("");
    load();
  }

  async function handleResetMfa(u: AdminUser) {
    if (
      !confirm(
        `Reset TOTP 2FA and revoke active sessions for ${u.email}? They will need to re-enroll on next login if MFA is required.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/admin/users/${u.id}/reset-mfa`, {
      method: "POST",
    });
    if (res.ok) {
      load();
    } else {
      const d = await res.json();
      alert(d.error || "2FA reset failed");
    }
  }

  async function patchUser(id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) load();
    else {
      const d = await res.json();
      alert(d.error || "Update failed");
    }
  }

  return (
    <AppShell>
      {(currentUser) =>
        currentUser.role !== "admin" ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
            Admin role required.
          </div>
        ) : (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1 className="text-2xl font-semibold text-white">
                Admin: Users &amp; Audit Logs
              </h1>
              <Link
                href="/admin/import"
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-purple-500"
              >
                <FileArchive className="h-4 w-4" />
                Hudu CSV / ZIP Import
              </Link>
            </div>

            <form
              onSubmit={handleInvite}
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5"
            >
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <UserPlus className="h-4 w-4 text-purple-400" />
                Invite / Create Team User
              </h2>
              {error && (
                <div className="rounded bg-red-500/15 px-3 py-2 text-xs text-red-300">
                  {error}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  type="email"
                  required
                  placeholder="Email (Google Workspace)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  required
                  placeholder="Display Name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  type="password"
                  required
                  minLength={10}
                  placeholder="Initial Password (min 10)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <select
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as "admin" | "tech" | "readonly")
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="tech">tech</option>
                  <option value="readonly">readonly</option>
                  <option value="admin">admin</option>
                </select>
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={mfaRequired}
                    onChange={(e) => setMfaRequired(e.target.checked)}
                  />
                  Require TOTP 2FA on login
                </label>
                <button
                  type="submit"
                  className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                >
                  Create User
                </button>
              </div>
            </form>

            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="mb-3 text-sm font-semibold text-white">
                Allow-Listed Users ({users.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-4">User</th>
                      <th className="py-2 pr-4">Role</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">MFA</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-white">
                            {u.display_name}
                          </div>
                          <div className="text-slate-400">{u.email}</div>
                        </td>
                        <td className="py-2.5 pr-4">
                          <select
                            value={u.role}
                            onChange={(e) =>
                              patchUser(u.id, { role: e.target.value })
                            }
                            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                          >
                            <option value="admin">admin</option>
                            <option value="tech">tech</option>
                            <option value="readonly">readonly</option>
                          </select>
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`rounded px-2 py-0.5 ${
                              u.is_active
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-red-500/20 text-red-300"
                            }`}
                          >
                            {u.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-slate-300">
                          {u.totp_enabled ? "Enrolled" : "Not enrolled"} •{" "}
                          {u.mfa_required ? "Required" : "Optional"}
                        </td>
                        <td className="flex flex-wrap gap-2 py-2.5">
                          <button
                            onClick={() => {
                              setResetTarget(u);
                              setResetPasswordVal("");
                              setResetStatus(null);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                            title="Reset user password and revoke sessions"
                          >
                            <KeyRound className="h-3 w-3 text-purple-400" />
                            Reset Password
                          </button>
                          <button
                            onClick={() => handleResetMfa(u)}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                            title="Reset TOTP 2FA and revoke sessions"
                          >
                            <ShieldOff className="h-3 w-3 text-amber-400" />
                            Reset 2FA
                          </button>
                          <button
                            onClick={() =>
                              patchUser(u.id, { mfaRequired: !u.mfa_required })
                            }
                            className="rounded border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                          >
                            {u.mfa_required ? "Unrequire MFA" : "Require MFA"}
                          </button>
                          <button
                            onClick={() =>
                              patchUser(u.id, { isActive: !u.is_active })
                            }
                            className="rounded border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                          >
                            {u.is_active ? "Deactivate" : "Reactivate"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">
                  Immutable Audit Logs
                </h2>
                <input
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  placeholder="Filter action (e.g. vault.reveal)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
                />
              </div>
              <div className="max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Time</th>
                      <th className="py-2 pr-3">User</th>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Target</th>
                      <th className="py-2 pr-3">Company</th>
                      <th className="py-2">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 pr-3 text-slate-400">
                          {new Date(l.created_at).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 text-slate-200">
                          {l.user_email ?? "system"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-purple-300">
                          {l.action}
                        </td>
                        <td className="py-2 pr-3 text-slate-300">
                          {l.target_type}
                        </td>
                        <td className="py-2 pr-3 text-slate-300">
                          {l.company_name ?? "-"}
                        </td>
                        <td className="py-2 text-slate-400">
                          {l.ip_address ?? "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            {resetTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
                <form
                  onSubmit={handleResetPassword}
                  className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
                >
                  <h3 className="text-lg font-semibold text-white">
                    Reset Password: {resetTarget.email}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Sets a new Notepass password and immediately revokes all
                    active sessions for this user.
                  </p>
                  {resetStatus && (
                    <div className="rounded bg-red-500/15 px-3 py-2 text-xs text-red-300">
                      {resetStatus}
                    </div>
                  )}
                  <label className="block text-xs text-slate-300">
                    New Password (min 10 characters)
                    <input
                      type="password"
                      required
                      minLength={10}
                      value={resetPasswordVal}
                      onChange={(e) => setResetPasswordVal(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setResetTarget(null)}
                      className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-500"
                    >
                      Reset Password
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )
      }
    </AppShell>
  );
}
