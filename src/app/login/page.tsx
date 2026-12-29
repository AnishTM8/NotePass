"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";

type Mode = "login" | "bootstrap" | "mfa-verify" | "mfa-enroll";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  useEffect(() => {
    async function init() {
      try {
        const statusRes = await fetch("/api/auth/status", {
          cache: "no-store",
        });
        const status = (await statusRes.json()) as { needsBootstrap: boolean };
        if (status.needsBootstrap) {
          setMode("bootstrap");
          setLoading(false);
          return;
        }

        const meRes = await fetch("/api/auth/me", { cache: "no-store" });
        if (meRes.ok) {
          const { user } = await meRes.json();
          const wantEnroll =
            typeof window !== "undefined" &&
            new URLSearchParams(window.location.search).get("enroll") === "1";

          if (user.needsMfaSetup || wantEnroll) {
            await startEnrollment();
            setMode("mfa-enroll");
          } else if (user.needsMfaChallenge) {
            setMode("mfa-verify");
          } else {
            router.replace("/companies");
            return;
          }
        }
      } finally {
        setLoading(false);
      }
    }
    init();
  }, [router]);

  async function startEnrollment() {
    setError(null);
    const res = await fetch("/api/auth/mfa/enroll", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Unable to start 2FA enrollment");
      return;
    }
    setQrDataUrl(data.qrDataUrl);
    setManualSecret(data.manualSecret);
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, displayName, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Bootstrap failed");
      return;
    }
    router.replace("/companies");
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Login failed");
      return;
    }
    if (data.mfaSetupRequired) {
      await startEnrollment();
      setMode("mfa-enroll");
      return;
    }
    if (data.mfaRequired) {
      setMode("mfa-verify");
      return;
    }
    router.replace("/companies");
  }

  async function handleVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/auth/mfa/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Verification failed");
      return;
    }
    if (data.recoveryCodes) {
      setRecoveryCodes(data.recoveryCodes);
      return;
    }
    router.replace("/companies");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-6 flex items-center gap-2.5">
          <ShieldCheck className="h-6 w-6 text-purple-400" />
          <div>
            <h1 className="text-xl font-semibold text-white">Notepass</h1>
            <p className="text-xs text-slate-400">
              Invite-only internal documentation &amp; vault
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        {recoveryCodes ? (
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-emerald-300">
              2FA Enabled — Save Your Recovery Codes
            </h2>
            <p className="text-xs text-slate-400">
              Each code can be used once if you lose your authenticator app.
              They will not be shown again.
            </p>
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-200">
              {recoveryCodes.map((rc) => (
                <div key={rc}>{rc}</div>
              ))}
            </div>
            <button
              onClick={() => router.replace("/companies")}
              className="w-full rounded-lg bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              Continue to Workspace
            </button>
          </div>
        ) : mode === "bootstrap" ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-3 text-xs text-purple-200">
              Initial setup: create the first administrator account. Public
              sign-up is disabled thereafter.
            </div>
            <label className="block text-xs text-slate-300">
              Workspace Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="block text-xs text-slate-300">
              Display Name
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
            <label className="block text-xs text-slate-300">
              Notepass Password (min 10 chars)
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-lg bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              Create Admin Account
            </button>
          </form>
        ) : mode === "login" ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <label className="block text-xs text-slate-300">
              Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                placeholder="tech@yourcompany.com"
              />
            </label>
            <label className="block text-xs text-slate-300">
              Password
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-lg bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              Sign In
            </button>
          </form>
        ) : mode === "mfa-enroll" ? (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            <h2 className="text-sm font-semibold text-white">
              Enroll TOTP Authenticator
            </h2>
            {qrDataUrl && (
              <div className="flex justify-center rounded-lg bg-white p-3">
                <img src={qrDataUrl} alt="TOTP QR Code" className="h-44 w-44" />
              </div>
            )}
            {manualSecret && (
              <div className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-center font-mono text-xs text-slate-300 break-all">
                {manualSecret}
              </div>
            )}
            <label className="block text-xs text-slate-300">
              Enter 6-digit code to activate
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-base tracking-widest text-white"
                placeholder="123456"
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-lg bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              Verify &amp; Enable 2FA
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            <h2 className="text-sm font-semibold text-white">
              Two-Factor Authentication
            </h2>
            <p className="text-xs text-slate-400">
              Enter the 6-digit code from your authenticator app or a one-time
              recovery code.
            </p>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-base tracking-widest text-white"
              placeholder="123456"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-purple-600 py-2 text-sm font-medium text-white hover:bg-purple-500"
            >
              Verify
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
