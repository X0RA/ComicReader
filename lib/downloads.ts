import { isOfflineReading } from "./offline";
import { clearUpscaleModels } from "./upscale/model-cache";
import { db, DownloadRecord } from './dexieDB';
import { archiveDirectory, openArchive, removeArchive, storageLock, supportsOPFS, verifyZip, writeArchive, uniqueId, namedLock, tryLock, writerKey, leaseKey } from './archiveStore';
import { createProgressTracker, resolveInFlightTotal, type DownloadProgress } from './download-progress';

export type { DownloadProgress };
export type DownloadProgressListener = (progress: DownloadProgress) => void;

export interface ComicSource { id: string; url: string; name?: string; size?: number }
const matchesSource = (row: DownloadRecord, comic: ComicSource) =>
  isOfflineReading() || (row.url === comic.url && (!comic.size || (row.catalogSize ?? row.fileSize) === comic.size));
export class ArchiveUnavailableError extends Error {}
export const isUnavailable = (error: unknown) => error instanceof ArchiveUnavailableError || (error instanceof DOMException && error.name === 'NotFoundError');
let channel: BroadcastChannel | undefined;
function cancellationChannel() {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('comic-storage-cancel');
    channel.onmessage = event => { if (event.data?.type === 'cancel') abortDownloads(event.data.id); };
  }
  return channel;
}
interface Transfer {
  id: string;
  progressKey: string;
  background: boolean;
  controller: AbortController;
  promise: Promise<void>;
  users: number;
  listeners: Set<DownloadProgressListener>;
  latest?: DownloadProgress;
}
let progressBus: BroadcastChannel | undefined;
const crossTabWaiters = new Map<string, Set<Transfer>>();
const makeProgressKey = (comic: ComicSource) => JSON.stringify([comic.id, comic.url]);
function progressChannel() {
  if (!progressBus && typeof BroadcastChannel !== 'undefined') {
    progressBus = new BroadcastChannel('comic-storage-progress');
    progressBus.onmessage = event => {
      const data = event.data as { key?: string; progress?: DownloadProgress } | undefined;
      if (!data?.key || !data.progress) return;
      const waiters = crossTabWaiters.get(data.key);
      if (!waiters) return;
      for (const waiter of waiters) emitProgress(waiter, data.progress, false);
    };
  }
  return progressBus;
}
function emitProgress(item: Transfer, progress: DownloadProgress, broadcast = true) {
  item.latest = progress;
  for (const listener of item.listeners) {
    try { listener(progress); } catch { /* ignore listener errors */ }
  }
  if (broadcast && progress.stage !== 'cached') {
    try { progressChannel()?.postMessage({ key: item.progressKey, progress }); } catch { /* ignore channel errors */ }
  }
}
const pendingTransfers = new Set<Promise<void>>();
const active = new Map<string, Transfer>();
export const getComicDownloadStatus = (id: string) => db.downloads.get(id);
export const getDownloadedComics = () => db.downloads.where('status').equals('completed').toArray();
export async function storageInfo() {
  const estimate = await navigator.storage?.estimate?.().catch(() => ({} as StorageEstimate)) ?? {};
  return { ...estimate, budget: Math.min(2 * 1024 ** 3, estimate.quota !== undefined ? estimate.quota / 4 : Infinity),
    persistent: await navigator.storage?.persisted?.().catch(() => false) ?? false };
}
export async function readStored(row: DownloadRecord): Promise<Blob> {
  const blob = row.backend === 'opfs' ? await openArchive(row.archiveFile!) : (await db.comicDownloads.get(row.id))?.data;
  if (!blob || blob.size !== row.fileSize) throw new ArchiveUnavailableError('Saved archive is missing or incomplete.');
  return blob;
}
// Caller holds the writer and exclusive reader lease. Publication uses the same order.
export async function removeStored(row: DownloadRecord) {
  await storageLock(() => db.transaction('rw', db.downloads, db.comicDownloads, async () => {
    await db.downloads.delete(row.id);
    await db.comicDownloads.delete(row.id);
  }));
  if ((row.archiveFile || row.pendingFile) && !await supportsOPFS()) return;
  if (row.archiveFile) await removeArchive(row.archiveFile);
  if (row.pendingFile) await removeArchive(row.pendingFile);
}
export async function enforceBudget(protectedId?: string) {
  const { budget } = await storageInfo();
  const rows = (await getDownloadedComics()).sort((a, b) => (a.lastAccessedAt ?? 0) - (b.lastAccessedAt ?? 0));
  let size = rows.reduce((sum, row) => sum + (row.fileSize ?? 0), 0);
  // Keep the newest archive even when it alone exceeds the budget.
  const newest = rows.at(-1)?.id;
  for (const row of rows) {
    if (size <= budget) break;
    if (row.id === protectedId || row.id === newest) continue;
    await tryLock(writerKey(row.id), () => tryLock(leaseKey(row.id), async () => {
      const current = await db.downloads.get(row.id);
      if (current?.token !== row.token || current?.status !== 'completed') return;
      await removeStored(current);
      size -= row.fileSize ?? 0;
    }));
  }
}
async function fetchHeaders(url: string, signal: AbortSignal, maxRetries = 2, revalidate = false) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await fetch(url, { signal, ...(revalidate ? { cache: 'no-cache' } : {}) }); }
    catch (error) {
      if (signal.aborted || attempt === maxRetries) throw error;
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 250 * 2 ** attempt);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
}
async function transfer(comic: ComicSource, item: Transfer) {
  const { controller } = item;
  const signal = controller.signal;
  // Fast path avoids waiting for a migration of an already readable archive.
  const cached = await namedLock(leaseKey(comic.id), async () => {
    const row = await db.downloads.get(comic.id);
    if (row?.status !== 'completed' || !matchesSource(row, comic)) return false;
    try { await readStored(row); return true; } catch (error) { if (!isUnavailable(error)) throw error; return false; }
  }, 'shared', signal);
  if (cached) {
    emitProgress(item, { stage: 'cached', receivedBytes: 0, totalBytes: comic.size || 0, percent: 100, bytesPerSecond: 0, etaSeconds: null }, false);
    return;
  }
  const waitKey = item.progressKey;
  progressChannel();
  let waiters = crossTabWaiters.get(waitKey);
  if (!waiters) { waiters = new Set(); crossTabWaiters.set(waitKey, waiters); }
  waiters.add(item);
  let crossTabActive = true;
  let fallbackPoll: ReturnType<typeof setInterval> | undefined;
  const syncFromDb = () => {
    void db.downloads.get(comic.id).then(row => {
      if (!crossTabActive || signal.aborted) return;
      if (row?.status !== 'in_progress' || row.url !== comic.url) return;
      const received = row.receivedBytes ?? 0;
      if (item.latest && (item.latest.stage !== 'downloading' || item.latest.receivedBytes >= received)) return;
      const resolved = resolveInFlightTotal(received, comic.size || 0);
      const percent = resolved.percent ?? (row.progress > 0 ? Math.min(99, row.progress) : null);
      emitProgress(item, {
        stage: 'downloading',
        receivedBytes: received,
        totalBytes: resolved.totalBytes,
        percent,
        bytesPerSecond: 0,
        etaSeconds: null,
      }, false);
    }).catch(() => {});
  };
  syncFromDb();
  if (typeof BroadcastChannel === 'undefined') {
    fallbackPoll = setInterval(syncFromDb, 350);
  }
  const stopCrossTab = () => {
    if (!crossTabActive) return;
    crossTabActive = false;
    clearInterval(fallbackPoll);
    const set = crossTabWaiters.get(waitKey);
    set?.delete(item);
    if (set && set.size === 0) crossTabWaiters.delete(waitKey);
  };
  try {
  await namedLock(writerKey(comic.id), async () => {
    stopCrossTab();
    signal.throwIfAborted();
    const saved = await db.downloads.get(comic.id);
    if (saved?.status === 'completed' && matchesSource(saved, comic)) {
      try {
        await readStored(saved);
        emitProgress(item, { stage: 'cached', receivedBytes: 0, totalBytes: saved.fileSize ?? comic.size ?? 0, percent: 100, bytesPerSecond: 0, etaSeconds: null }, false);
        return;
      } catch (error) { if (!isUnavailable(error)) throw error; }
    }
    if (isOfflineReading()) throw new Error('This comic is not downloaded on this device. Connect to the internet and download it first.');
    const backend = await supportsOPFS() ? 'opfs' : 'idb';
    const token = uniqueId();
    const pendingFile = backend === 'opfs' ? `${token}.cbz` : undefined;
    const { size: _expectedSize, ...recordBase } = comic;
    await storageLock(() => db.downloads.put({ ...recordBase, backend, token, pendingFile, archiveFile: saved?.archiveFile, previous: saved?.status === 'completed' ? saved : undefined, status: 'in_progress', progress: 0, updatedAt: Date.now() }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let published = false;
    if (!navigator.locks) {
      heartbeat = setInterval(() => {
        void db.downloads.where('id').equals(comic.id).modify(row => {
          if (row.token === token && row.status === 'in_progress') row.updatedAt = Date.now();
        }).catch(() => {});
      }, 15_000);
    }
    const watchdog = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('Download stalled. Please try again.')), ms);
    };
    try {
      const hasFallback = saved?.status === 'completed';
      emitProgress(item, { stage: 'connecting', receivedBytes: 0, totalBytes: comic.size || 0, percent: null, bytesPerSecond: 0, etaSeconds: null });
      watchdog(hasFallback ? 10_000 : 90_000);
      const response = await fetchHeaders(comic.url, signal, hasFallback ? 0 : 2, hasFallback);
      if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}).`);
      const encoding = response.headers.get('Content-Encoding')?.trim().toLowerCase();
      const isEncoded = !!encoding && encoding !== 'identity';
      const parsedLength = Number(response.headers.get('Content-Length'));
      const headerTotal = !isEncoded && Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : 0;
      const displayTotal = headerTotal || comic.size || 0;
      if (item.background) {
        const { budget } = await storageInfo();
        const used = (await getDownloadedComics()).reduce((sum, row) => sum + (row.fileSize ?? 0), 0);
        if (item.background && headerTotal && used + headerTotal > budget) { controller.abort(); throw new Error('Preload skipped: cache budget reached.'); }
      }
      const tracker = createProgressTracker(displayTotal, headerTotal > 0);
      emitProgress(item, tracker.start(performance.now()));
      let received = 0, lastProgressEmit = 0, lastDbUpdate = 0, reachedTotal = false, crossedEstimate = false;
      watchdog(60_000);
      const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, output) {
          watchdog(60_000);
          received += chunk.byteLength;
          const now = performance.now();
          const justReachedTotal = !reachedTotal && displayTotal > 0 && received >= displayTotal;
          if (justReachedTotal) reachedTotal = true;
          const justCrossedEstimate = !crossedEstimate && displayTotal > 0 && received > displayTotal;
          if (justCrossedEstimate) crossedEstimate = true;
          if (received === chunk.byteLength || justReachedTotal || justCrossedEstimate || now - lastProgressEmit >= 80) {
            lastProgressEmit = now;
            emitProgress(item, tracker.update(received, now));
          }
          const wallNow = Date.now();
          if (wallNow - lastDbUpdate > 500) {
            lastDbUpdate = wallNow;
            const snapshotReceived = received;
            const { percent } = resolveInFlightTotal(snapshotReceived, displayTotal);
            const dbPercent = percent ?? 0;
            void db.downloads.where('id').equals(comic.id).modify(row => {
              if (row.token === token && row.status === 'in_progress') {
                row.receivedBytes = snapshotReceived;
                row.progress = dbPercent;
                row.updatedAt = wallNow;
              }
            }).catch(() => {});
          }
          output.enqueue(chunk);
        }
      }), { signal });
      const blob = pendingFile ? await writeArchive(pendingFile, stream, signal) : await new Response(stream).blob();
      clearTimeout(timer);
      signal.throwIfAborted();
      if (blob.size !== received || (headerTotal && received < headerTotal)) throw new Error('The download was truncated.');
      if (saved?.status === 'completed' && saved.url === comic.url && comic.size && blob.size === saved.fileSize && blob.size !== comic.size) {
        throw new Error('The updated archive is not yet available.');
      }
      emitProgress(item, { stage: 'verifying', receivedBytes: received, totalBytes: blob.size, percent: 100, bytesPerSecond: 0, etaSeconds: null });
      await verifyZip(blob);
      emitProgress(item, { stage: 'saving', receivedBytes: received, totalBytes: blob.size, percent: 100, bytesPerSecond: 0, etaSeconds: null });
      await namedLock(leaseKey(comic.id), () => storageLock(async () => {
        signal.throwIfAborted();
        if (item.background) {
          const { budget } = await storageInfo();
          const used = (await getDownloadedComics()).reduce((sum, row) => sum + (row.fileSize ?? 0), 0);
          if (item.background && used + blob.size > budget) {
            controller.abort();
            throw new Error('Preload skipped: cache budget reached.');
          }
        }
        await db.transaction('rw', db.downloads, db.comicDownloads, async () => {
          if ((await db.downloads.get(comic.id))?.token !== token) throw new Error('Download cancelled.');
          if (backend === 'idb') await db.comicDownloads.put({ ...recordBase, data: blob, status: 'completed', progress: 100, fileSize: blob.size });
          else await db.comicDownloads.delete(comic.id);
          await db.downloads.put({ ...recordBase, backend, token, archiveFile: pendingFile, status: 'completed', progress: 100, fileSize: blob.size, catalogSize: comic.size || undefined, receivedBytes: received, downloadedAt: Date.now(), lastAccessedAt: Date.now(), updatedAt: Date.now() });
        });
        published = true;
        if (saved?.archiveFile) await removeArchive(saved.archiveFile).catch(console.warn);
      }), 'exclusive', signal);
    } catch (error) {
      if (!published) {
        if (pendingFile) await removeArchive(pendingFile).catch(() => {});
        await storageLock(async () => {
          if ((await db.downloads.get(comic.id))?.token !== token) return;
          if (saved?.status === 'completed') await db.downloads.put(saved);
          else await db.downloads.update(comic.id, { status: 'failed', pendingFile: undefined, error: error instanceof Error ? error.message : String(error) });
        }).catch(console.warn);
      }
      throw error;
    } finally { clearTimeout(timer); clearInterval(heartbeat); }
  }, 'exclusive', signal);
  } finally {
    stopCrossTab();
  }
  if (!item.background) await enforceBudget(comic.id).catch(console.warn);
}
export function downloadComic(comic: ComicSource, signal?: AbortSignal, background = false, onProgress?: DownloadProgressListener): Promise<void> {
  cancellationChannel();
  if (signal?.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([comic.id, comic.url, comic.size ?? 0]);
  const listener: DownloadProgressListener | undefined = onProgress ? progress => onProgress(progress) : undefined;
  let entry = active.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    const item: Transfer = { id: comic.id, progressKey: makeProgressKey(comic), background, controller, users: 0, promise: Promise.resolve(), listeners: new Set() };
    if (listener) item.listeners.add(listener);
    item.promise = transfer(comic, item).finally(() => { pendingTransfers.delete(item.promise); if (active.get(key) === item) active.delete(key); });
    pendingTransfers.add(item.promise);
    active.set(key, item);
    entry = item;
  } else if (listener) {
    entry.listeners.add(listener);
    if (entry.latest) {
      try { listener(entry.latest); } catch { /* ignore listener errors */ }
    }
  }
  const item = entry;
  if (!background) item.background = false;
  item.users++;
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const done = (error?: unknown) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', aborted);
      if (listener) item.listeners.delete(listener);
      item.users--;
      if (!item.users && signal?.aborted) item.controller.abort(signal.reason);
      if (error !== undefined) reject(error); else resolve();
    };
    const aborted = () => done(signal?.reason ?? new DOMException('Cancelled', 'AbortError'));
    signal?.addEventListener('abort', aborted, { once: true });
    item.promise.then(() => done(), done);
  });
}
let preload: Promise<void> | undefined;
let preloadId: string | undefined;
export function preloadComic(comic: ComicSource) {
  if (isOfflineReading()) return;
  if (!preload) {
    preloadId = comic.id;
    preload = downloadComic(comic, undefined, true).catch(() => {}).finally(() => { preload = undefined; preloadId = undefined; });
  }
}
export async function withArchive<T>(comic: ComicSource, fn: (blob: Blob, record: DownloadRecord) => Promise<T>, signal?: AbortSignal, onProgress?: DownloadProgressListener): Promise<T> {
  if (preloadId && preloadId !== comic.id) {
    for (const item of active.values()) if (item.id === preloadId && item.background) item.controller.abort();
  }
  for (let attempt = 0; ; attempt++) {
    let refreshError: unknown;
    try { await downloadComic(comic, signal, false, onProgress); }
    catch (error) {
      signal?.throwIfAborted();
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      refreshError = error;
    }
    let storageFailure = false;
    try {
      return await namedLock(leaseKey(comic.id), async () => {
        let blob: Blob, record: DownloadRecord;
        try {
          const row = await db.downloads.get(comic.id);
          if (refreshError && (row?.status !== 'completed' || matchesSource(row, comic))) throw refreshError;
          if (!row || (!refreshError && !matchesSource(row, comic)) || row.status !== 'completed') throw new ArchiveUnavailableError('Archive no longer available.');
          blob = await readStored(row);
          record = row;
        } catch (error) { storageFailure = isUnavailable(error); throw error; }
        // Record open time immediately so leaving before background extraction finishes still updates LRU order.
        await db.downloads.update(comic.id, { lastAccessedAt: Date.now() }).catch(console.warn);
        // Callback failures (including OOM) are not evidence that stored bytes are bad.
        return await fn(blob, record);
      }, 'shared', signal);
    } catch (error) {
      if (!storageFailure || attempt > 0 || signal?.aborted) throw error;
      // Eviction may have occurred between the cache lookup and acquiring the
      // reader lease. Retry only a confirmed missing or size-mismatched archive.
    }
  }
}

function abortDownloads(id?: string) {
  for (const item of active.values()) if (id === undefined || id === item.id) item.controller.abort();
}
export async function deleteDownloadedComic(id: string) {
  abortDownloads(id);
  cancellationChannel()?.postMessage({ type: 'cancel', id });
  await namedLock(writerKey(id), () => namedLock(leaseKey(id), async () => {
    const row = await db.downloads.get(id);
    if (row) await removeStored(row); else await db.comicDownloads.delete(id);
  }));
}
export async function clearDownloads() {
  abortDownloads();
  cancellationChannel()?.postMessage({ type: 'cancel' });
  const ids = new Set([...(await db.downloads.toCollection().primaryKeys()), ...(await db.comicDownloads.toCollection().primaryKeys())]);
  for (const id of ids) await deleteDownloadedComic(String(id));
  await sweepArchives();
}
export async function sweepArchives() {
  if (!await supportsOPFS()) return;
  await storageLock(async () => {
    const files: string[] = [];
    for await (const name of (await archiveDirectory() as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) files.push(name);
    const referenced = new Set((await db.downloads.toArray()).flatMap(row => [row.archiveFile, row.pendingFile]));
    for (const name of files) if (!name.startsWith('.probe-') && !referenced.has(name)) await removeArchive(name);
  });
}
export async function hardReset(reload = true, onDatabaseReset?: () => void) {
  abortDownloads();
  cancellationChannel()?.postMessage({ type: 'cancel' });
  await Promise.allSettled(pendingTransfers);
  let cleanupError: unknown;
  await storageLock(async () => {
    // A blocked deleteDatabase request can succeed later, after a failed reset was reported.
    // Clearing all stores in one transaction commits or rolls back before files are removed.
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) await table.clear();
    });
    try { onDatabaseReset?.(); } catch (error) { cleanupError = error; }
    // Database reset remains useful even if OPFS is denied or unavailable.
    let root: FileSystemDirectoryHandle | undefined;
    try { root = await navigator.storage?.getDirectory?.(); } catch { /* unavailable backend */ }
    try {
      await root?.removeEntry('archives', { recursive: true });
    } catch (error) {
      if (!isUnavailable(error)) cleanupError = new Error('Database reset succeeded, but archive files could not be removed. Retry the reset.');
    }
  });
  await clearUpscaleModels();
  if (cleanupError) throw cleanupError;
  if (reload) location.reload();
}
