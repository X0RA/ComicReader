"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { db } from "@/lib/dexieDB";
import { SOURCES_CHANGED, SOURCES_KEY, fetchCatalog, filterActiveSources, getSources, normalizeSourceUrl, mergeCatalogs, rememberLegacySourceId, resolveSourceIdForUrl, saveSources, type CatalogSource } from "@/lib/sources";

const button = "min-h-11 rounded-lg border px-4 text-sm font-medium disabled:opacity-50 hover:bg-accent";
const field = "mt-1.5 w-full rounded-lg border bg-background p-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function SourceSettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [sources, setSources] = useState<CatalogSource[]>([]);
  const [url, setUrl] = useState(""), [name, setName] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => setSources(getSources());
    const storage = (event: StorageEvent) => { if (event.key === SOURCES_KEY || event.key === null) refresh(); };
    refresh();
    window.addEventListener(SOURCES_CHANGED, refresh);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(SOURCES_CHANGED, refresh);
      window.removeEventListener("storage", storage);
    };
  }, []);

  async function add() {
    setBusy(true); onBusyChange?.(true); setError(null);
    try {
      const href = normalizeSourceUrl(url);
      if (getSources().some(source => source.url === href)) throw new Error("That source is already in your library.");
      const source: CatalogSource = { id: resolveSourceIdForUrl(href), name: name.trim() || new URL(href).hostname, url: href, isDefault: false };
      // Check it's reachable and readable before saving, so a typo doesn't silently add nothing.
      const items = await fetchCatalog(source);
      const next = await db.transaction("rw", "comics", async () => {
        const current = getSources();
        if (current.some(item => item.url === href)) throw new Error("That source is already in your library.");
        const updated = [...current, source];
        await db.comics.put({ id: `source:${source.id}`, content: items });
        const root = await db.comics.get("root");
        const existing = (root?.content ?? []).filter(item => item.id !== `source:${source.id}`);
        await db.comics.put({ id: "root", content: [...existing, ...mergeCatalogs([{ source, items }])] });
        return updated;
      });
      saveSources(next);
      setUrl(""); setName("");
    } catch (err) {
      setError(err instanceof TypeError ? "Couldn't reach that URL. Check it, and that the server allows cross-origin requests (CORS)." : err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); onBusyChange?.(false); }
  }

  async function remove(id: string) {
    setBusy(true); onBusyChange?.(true); setError(null);
    try {
      const removed = getSources().find(source => source.id === id);
      const remaining = await db.transaction("rw", "comics", async () => {
        const next = getSources().filter(source => source.id !== id);
        await db.comics.delete(`source:${id}`);
        const root = await db.comics.get("root");
        if (root) await db.comics.put({ id: "root", content: filterActiveSources(root.content, next) });
        return next;
      });
      if (removed) rememberLegacySourceId(removed);
      saveSources(remaining);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); onBusyChange?.(false); }
  }

  return <section aria-labelledby="sources-title" className="space-y-4">
    <div><h2 id="sources-title" className="text-xl font-semibold tracking-tight">Catalog sources</h2>
      <p className="mt-1 text-sm text-muted-foreground">Default sources are configured via <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">NEXT_PUBLIC_DEFAULT_SOURCES</code> in <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">.env</code>. Extra sources added below stay on this device; downloaded comics remain readable if a source is removed.</p></div>
    {sources.length > 0 ? <ul className="border-t" aria-label="Catalog sources">
      {sources.map(source => <li key={source.id} className="flex min-h-[64px] items-center gap-3 border-b py-2 pl-2">
        <div className="min-w-0 flex-1"><p className="truncate font-medium">{source.name}{source.isDefault && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">Default</span>}</p>
          <p className="truncate font-mono text-xs text-muted-foreground" title={source.url}>{source.url}</p></div>
        {!source.isDefault && <button type="button" aria-label={`Remove ${source.name}`} disabled={busy} onClick={() => remove(source.id)} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 aria-hidden="true" size={18} strokeWidth={1.8} /></button>}
      </li>)}
    </ul> : <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No catalog sources configured yet. Add a comic server catalog URL below, or set <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">NEXT_PUBLIC_DEFAULT_SOURCES</code> in <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">.env</code>.</p>}
    <form className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[2fr_1fr_auto] sm:items-end" onSubmit={event => { event.preventDefault(); void add(); }}>
      <label className="text-sm">Catalog URL<input type="url" required className={field} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://example.com/contents.json" disabled={busy} /></label>
      <label className="text-sm">Name <span className="text-muted-foreground">(optional)</span><input className={field} value={name} onChange={event => setName(event.target.value)} maxLength={80} disabled={busy} /></label>
      <button type="submit" className={button} disabled={busy || !url.trim()}>{busy ? "Checking…" : "Add source"}</button>
    </form>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
  </section>;
}
