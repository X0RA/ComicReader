'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { Check, Trash2 } from 'lucide-react';
import { getDownloadedComics, deleteDownloadedComic, clearDownloads, hardReset, storageInfo } from '@/lib/downloads';
import { maintainArchives } from '@/lib/archiveMaintenance';
import { LibraryHeader } from '@/components/library-header';
import { OfflineStatus } from '@/components/offline-support';
import { SourceSettings } from '@/components/source-settings';
import { clearLegacySourceIds, saveSources } from '@/lib/sources';
import Link from 'next/link';

interface CachedComic { id: string; name: string; totalSize: number; downloadedAt?: number }
type Confirmation = { kind: 'delete'; comic: CachedComic } | { kind: 'clear' | 'reset' };
const button = 'min-h-11 rounded-lg border px-4 text-sm font-medium disabled:opacity-50 hover:bg-accent';
const danger = `${button} border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20`;
const size = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(2)} MB`;
};

export default function DownloadedPage() {
  const [comics, setComics] = useState<CachedComic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof storageInfo>> | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const maintenance = useRef<Promise<void>>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { setTheme } = useTheme();

  async function load() {
    const downloads = await getDownloadedComics();
    setComics(downloads.map(entry => ({
      id: entry.id, name: entry.name || entry.id, totalSize: entry.fileSize || 0,
      downloadedAt: entry.lastAccessedAt || entry.downloadedAt,
    })).sort((a, b) => (b.downloadedAt ?? 0) - (a.downloadedAt ?? 0)));
    setStorage(await storageInfo());
  }

  useEffect(() => {
    maintenance.current = maintainArchives();
    void maintenance.current.then(load).catch(err => setError(`Archive maintenance failed: ${String(err)}`));
    load().catch(err => setError(`Failed to load downloads: ${String(err)}`)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!confirmation) return;
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => { element?.close(); if (previous?.isConnected) previous.focus(); };
  }, [confirmation]);

  async function confirm() {
    if (!confirmation || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (confirmation.kind === 'delete') {
        await deleteDownloadedComic(confirmation.comic.id);
      } else if (confirmation.kind === 'clear') {
        // Remove blobs and all download metadata, preserving catalog and progress.
        await clearDownloads();
      } else {
        // Use the storage manager to cancel transfers and remove OPFS archives safely.
        await maintenance.current?.catch(console.warn);
        await hardReset(false, () => {
          localStorage.removeItem('comic-reader-view-options');
          clearLegacySourceIds();
          saveSources([]);
          setTheme('gruvbox');
          localStorage.removeItem('theme');
        });
      }
      await load();
      setConfirmation(null);
    } catch (err) {
      void load().catch(console.warn);
      setError(`Unable to ${confirmation.kind === 'reset' ? 'reset app data' : 'delete downloads'}: ${String(err)}`);
    } finally { setBusy(false); }
  }

  const title = confirmation?.kind === 'reset' ? 'Reset everything?' : confirmation?.kind === 'clear' ? 'Clear all downloads?' : 'Remove downloaded comic?';
  const totalDownloaded = comics.reduce((total, comic) => total + comic.totalSize, 0);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1040px] flex-col gap-6 px-4 pt-3 pb-16 sm:gap-8 sm:px-6 sm:pt-7">
      <div className="space-y-2">
        <LibraryHeader section="storage" showOfflineStatus={false} />
        <OfflineStatus />
      </div>

      <section aria-labelledby="downloads-title" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 id="downloads-title" className="text-[32px] font-semibold tracking-tight">Downloaded</h1>
            <p className="mt-1 font-mono text-xs text-muted-foreground" aria-live="polite">
              {loading ? 'Loading downloads…' : `${comics.length} ${comics.length === 1 ? 'comic' : 'comics'} · ${size(totalDownloaded)}`}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={button} disabled={loading || busy || sourceBusy} onClick={() => setConfirmation({ kind: 'reset' })}>Hard reset</button>
            <button type="button" className={danger} disabled={loading || busy || !comics.length} onClick={() => setConfirmation({ kind: 'clear' })}>Clear all</button>
          </div>
        </div>

        {storage && <div className="space-y-3 rounded-2xl border bg-card p-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="font-medium text-card-foreground">Device storage</p>
              <p className="font-mono text-xs text-muted-foreground">
                {size(storage.usage ?? 0)} used · {size(storage.budget)} cache limit
              </p>
            </div>
            {storage.persistent ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-read-surface px-3 py-1 text-xs font-medium text-read-foreground">
                <Check aria-hidden="true" className="size-3.5" strokeWidth={2.2} />
                Persistent storage on
              </span>
            ) : (
              <button
                type="button"
                disabled={!navigator.storage?.persist}
                className="min-h-9 rounded-lg border px-3 text-xs font-medium text-primary hover:bg-accent disabled:opacity-50"
                onClick={async () => {
                  try { await navigator.storage?.persist?.(); setStorage(await storageInfo()); }
                  catch (err) { setError(String(err)); }
                }}
              >
                Keep storage persistent
              </button>
            )}
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            Oldest cached comics are cleared automatically when space runs low — your reading progress and bookmarks are always kept.
          </p>

          <p className="border-t pt-3 text-xs leading-relaxed text-muted-foreground">
            Clearing browser site data removes downloads, progress, and bookmarks. On iPhone or iPad, open the installed Home Screen app while online to save comics for offline reading.
          </p>
        </div>}

        {error && !confirmation && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{error}</p>}

        {!loading && comics.length === 0 && <div className="border-y py-12 text-center">
          <p className="text-sm font-medium text-foreground">No comics downloaded yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Open any comic from your library to cache it for offline reading.</p>
          <Link href="/" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">Browse library</Link>
        </div>}

        {comics.length > 0 && <ul className="border-t" aria-label="Downloaded comics" aria-busy={loading}>
          {comics.map(comic => <li key={comic.id} className="flex min-h-[76px] items-center gap-3 border-b py-2 pl-2 sm:gap-5">
            <div className="min-w-0 flex-1">
              <Link href={`/read/${encodeURIComponent(comic.id)}`} className="block truncate py-2 font-medium text-primary hover:underline" title={comic.name}>{comic.name.replace(/\.cbz$/i, '')}</Link>
              <p className="mt-1 text-xs text-muted-foreground">{comic.downloadedAt ? <>Last opened <time dateTime={new Date(comic.downloadedAt).toISOString()}>{new Date(comic.downloadedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</time></> : 'Open time unavailable'}</p>
            </div>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{size(comic.totalSize)}</span>
            <button type="button" disabled={busy} aria-label={`Delete ${comic.name}`} onClick={() => setConfirmation({ kind: 'delete', comic })} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 aria-hidden="true" size={18} strokeWidth={1.8} /></button>
          </li>)}
        </ul>}
      </section>

      <SourceSettings onBusyChange={setSourceBusy} />

      <dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-description" onCancel={event => { event.preventDefault(); if (!busy) setConfirmation(null); }} className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border bg-card p-6 text-card-foreground shadow-xl backdrop:bg-black/60">
        <h2 id="confirm-title" className="text-xl font-semibold">{title}</h2>
        <p id="confirm-description" className="mt-3 break-words text-sm leading-relaxed text-muted-foreground">{confirmation?.kind === 'reset' ? 'This clears all downloaded comics, reading progress, bookmarks, reader settings, cached upscaling models, added sources, and your saved theme on this device. This cannot be undone.' : confirmation?.kind === 'clear' ? 'Remove all downloaded comics from this device? Your reading progress, bookmarks, and settings will stay intact, and you can re-download comics anytime.' : `Remove ${confirmation?.kind === 'delete' ? confirmation.comic.name : 'this comic'} from this device? You can download it again from the library.`}</p>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button ref={cancel} type="button" disabled={busy} className={button} onClick={() => { setConfirmation(null); setError(null); }}>Cancel</button>
          <button type="button" disabled={busy} className={danger} onClick={confirm}>{busy ? 'Removing…' : confirmation?.kind === 'reset' ? 'Hard reset' : confirmation?.kind === 'clear' ? 'Clear all' : 'Delete'}</button>
        </div>
      </dialog>
    </main>
  );
}
