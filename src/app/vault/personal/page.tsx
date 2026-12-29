"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { VaultMetadataItem, VaultPanel } from "@/components/VaultPanel";

export default function PersonalVaultPage() {
  const [items, setItems] = useState<VaultMetadataItem[]>([]);

  async function load() {
    const res = await fetch("/api/vault/personal", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setItems(data.credentials || []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <AppShell>
      {() => (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            Strictly scoped to your user account. Invisible to all other team
            members and completely excluded from AI search &amp; RAG.
          </div>
          <VaultPanel
            scope="personal"
            items={items}
            canEdit={true}
            onChanged={load}
          />
        </div>
      )}
    </AppShell>
  );
}
