"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Archive,
  Bot,
  Building2,
  ExternalLink,
  KeyRound,
  LogOut,
  Moon,
  Search,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "tech" | "readonly";
  mfaRequired: boolean;
  totpEnabled: boolean;
  mfaVerified: boolean;
  needsMfaChallenge: boolean;
  needsMfaSetup: boolean;
}

interface SearchResult {
  type: "company" | "doc" | "asset" | "vault";
  id: string;
  title: string;
  subtitle: string | null;
  companyId: string;
  companyName: string;
  companySlug: string;
}

function buildResultHref(r: SearchResult): string {
  const base = `/companies/${r.companySlug}`;
  if (r.type === "doc") {
    return `${base}?tab=docs&docId=${encodeURIComponent(r.id)}`;
  }
  if (r.type === "vault") {
    return `${base}?tab=vault&vaultId=${encodeURIComponent(r.id)}`;
  }
  if (r.type === "asset") {
    return `${base}?tab=assets&assetId=${encodeURIComponent(r.id)}`;
  }
  return `${base}?tab=overview`;
}

function getResultActionLabel(type: SearchResult["type"]): string {
  switch (type) {
    case "doc":
      return "Open doc";
    case "vault":
      return "Open vault";
    case "asset":
      return "Open asset";
    default:
      return "Open workspace";
  }
}

export function AppShell({
  children,
}: {
  children: (user: CurrentUser) => React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem("notepass-theme");
    if (saved === "light") {
      setTheme("light");
      document.documentElement.classList.add("light");
    } else {
      setTheme("dark");
      document.documentElement.classList.remove("light");
    }
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("notepass-theme", next);
    if (next === "light") {
      document.documentElement.classList.add("light");
    } else {
      document.documentElement.classList.remove("light");
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          router.replace("/login");
          return;
        }
        const data = (await res.json()) as { user: CurrentUser };
        if (!active) return;
        if (data.user.needsMfaChallenge || data.user.needsMfaSetup) {
          router.replace("/login");
          return;
        }
        setUser(data.user);
      })
      .catch(() => {
        router.replace("/login");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const data = (await res.json()) as { results: SearchResult[] };
          setResults(data.results || []);
          setSearchOpen(true);
        }
      } finally {
        setSearching(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSearchOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        Loading Notepass...
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const navItems = [
    { href: "/companies", label: "Companies", icon: Building2 },
    { href: "/vault/personal", label: "Personal", icon: KeyRound },
    { href: "/ai", label: "AI", icon: Bot },
    { href: "/archives", label: "Archives", icon: Archive },
    ...(user.role === "admin"
      ? [{ href: "/admin/users", label: "Admin", icon: Users }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex shrink-0 items-center gap-4">
            <Link
              href="/companies"
              className="flex items-center gap-2 text-lg font-semibold tracking-tight text-white"
            >
              <ShieldCheck className="h-5 w-5 text-purple-400" />
              Notepass
            </Link>
            <nav className="hidden items-center gap-1 lg:flex">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
                      active
                        ? "bg-purple-500/15 text-purple-300"
                        : "text-slate-300 hover:bg-slate-800 hover:text-white"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div
            ref={searchBoxRef}
            className="relative min-w-[220px] max-w-xl flex-1"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={query}
                onFocus={() => results.length > 0 && setSearchOpen(true)}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search companies, docs, assets, vault..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-8 text-sm text-slate-100 placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setResults([]);
                    setSearchOpen(false);
                  }}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {searchOpen && (
              <div className="absolute left-0 right-0 top-11 z-40 max-h-96 min-w-[440px] overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-2 shadow-2xl">
                {searching && (
                  <div className="px-3 py-2 text-xs text-slate-400">
                    Searching...
                  </div>
                )}
                {!searching && results.length === 0 && (
                  <div className="px-3 py-2 text-xs text-slate-400">
                    No matching results.
                  </div>
                )}
                {results.map((r) => (
                  <div
                    key={`${r.type}-${r.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg p-2.5 hover:bg-slate-800/80"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-purple-300">
                          {r.type}
                        </span>
                        <Link
                          href={buildResultHref(r)}
                          onClick={() => setSearchOpen(false)}
                          className="truncate text-sm font-medium text-white hover:text-purple-300"
                        >
                          {r.title}
                        </Link>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-400">
                        {[r.companyName, r.subtitle].filter(Boolean).join(" • ")}
                      </div>
                    </div>
                    <Link
                      href={buildResultHref(r)}
                      onClick={() => setSearchOpen(false)}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-500"
                    >
                      {getResultActionLabel(r.type)}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <button
              onClick={toggleTheme}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
              title={
                theme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <Link
              href="/login?enroll=1"
              className="whitespace-nowrap rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
              title="Manage TOTP 2FA"
            >
              {user.totpEnabled ? "2FA On" : "Setup 2FA"}
            </Link>
            <div className="hidden text-right text-xs sm:block">
              <div className="font-medium text-white">{user.displayName}</div>
              <div className="uppercase text-slate-400">{user.role}</div>
            </div>
            <button
              onClick={handleLogout}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">{children(user)}</main>
    </div>
  );
}