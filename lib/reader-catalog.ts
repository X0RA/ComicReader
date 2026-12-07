import type { ContentItem, File } from "./types";

export interface ReaderChapter {
  comic: File;
  previous?: File;
  next?: File;
  folderId: string;
  seriesKey?: string;
}

export interface FindReaderChapterOptions {
  mode?: "series" | "folder";
}

const READABLE_ARCHIVE = /(?:^|\.)(?:cbz|zip)$/i;
const LOCAL_SOURCE_ID = "__local__";
const LOCAL_FOLDER_ID = "__local_folder__";

/** Next.js App Router dynamic params keep percent-encoding (e.g. `%3A` in extra-source IDs). */
export function decodeComicRouteId(value: string): string {
  try { return decodeURIComponent(value); } catch { return value; }
}

function isReadableFile(item: ContentItem): item is File {
  return item.type === "file" && READABLE_ARCHIVE.test(item.extension || item.name);
}

function anilistSeriesId(file: File): number | null {
  const rawId = file.metadata?.series?.id;
  return typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
}

function isPutioFolderId(id: string): boolean {
  return id === "putio-root" || id.endsWith(":putio-root");
}

function parseNumericRange(value: unknown): [number, number] {
  if (typeof value === "number") {
    return Number.isFinite(value) ? [value, value] : [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  }
  if (typeof value !== "string") return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const match = value.match(/(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?/);
  if (!match) return [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const start = Number.parseFloat(match[1]);
  const end = match[2] ? Number.parseFloat(match[2]) : start;
  return [start, end];
}

function compareRanges(a: unknown, b: unknown): number {
  const [startA, endA] = parseNumericRange(a);
  const [startB, endB] = parseNumericRange(b);
  if (startA !== startB) return startA - startB;
  if (endA !== endB) return endA - endB;
  return 0;
}

function compareSeriesFiles(a: File, b: File): number {
  const byVol = compareRanges(
    a.metadata?.volume ?? a.metadata?.publication?.number,
    b.metadata?.volume ?? b.metadata?.publication?.number
  );
  if (byVol !== 0) return byVol;

  const byChapter = compareRanges(a.metadata?.chapter, b.metadata?.chapter);
  if (byChapter !== 0) return byChapter;

  const byPart = compareRanges(
    a.metadata?.part ?? a.metadata?.publication?.part,
    b.metadata?.part ?? b.metadata?.publication?.part
  );
  if (byPart !== 0) return byPart;

  return a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" });
}

interface ScopedFile {
  file: File;
  folderId: string;
  sourceId: string;
  sourceRootId: string;
}

function collectScopedFiles(
  items: ContentItem[],
  folderId: string,
  sourceId: string,
  sourceRootId: string,
  hasMixedSources: boolean,
  out: ScopedFile[]
): void {
  for (const item of items) {
    if (item.type === "folder") {
      if (folderId === "0" && item.id.startsWith("source:")) {
        const nextSourceId = item.sourceId ?? item.id.slice("source:".length);
        collectScopedFiles(item.children, item.id, nextSourceId, item.id, hasMixedSources, out);
      } else {
        const nextSourceRoot = folderId === "0" && hasMixedSources ? LOCAL_FOLDER_ID : sourceRootId;
        collectScopedFiles(item.children, item.id, sourceId, nextSourceRoot, hasMixedSources, out);
      }
    } else if (isReadableFile(item)) {
      const effectiveFolderId = folderId === "0" && hasMixedSources ? LOCAL_FOLDER_ID : folderId;
      const effectiveSourceRoot = folderId === "0" && hasMixedSources ? LOCAL_FOLDER_ID : sourceRootId;
      out.push({ file: item, folderId: effectiveFolderId, sourceId, sourceRootId: effectiveSourceRoot });
    }
  }
}

/**
 * Resolves previous/next chapter navigation.
 * In "series" mode (default), comics navigate in the same series grouping and volume/chapter order
 * shown in SeriesDetail (except bare un-wrapped root downloads, which keep root sibling order).
 * In "folder" mode, navigation stays within the current folder in natural filename order.
 */
export function findReaderChapter(
  items: ContentItem[],
  id: string,
  folderId = "0",
  options: FindReaderChapterOptions = {}
): ReaderChapter | undefined {
  const hasMixedSources =
    folderId === "0" &&
    items.some(item => item.type === "folder" && item.id.startsWith("source:")) &&
    items.some(item => !(item.type === "folder" && item.id.startsWith("source:")));

  const scoped: ScopedFile[] = [];
  collectScopedFiles(items, folderId, LOCAL_SOURCE_ID, folderId, hasMixedSources, scoped);
  const target = scoped.find(entry => entry.file.id === id);
  if (!target) return undefined;

  const sameSource = scoped.filter(entry => entry.sourceRootId === target.sourceRootId);

  // Map folders with a single unambiguous AniList series ID (matching library-catalog.ts).
  const folderSeriesIds = new Map<string, Set<number>>();
  for (const entry of sameSource) {
    const sid = anilistSeriesId(entry.file);
    if (!sid || entry.folderId === target.sourceRootId || isPutioFolderId(entry.folderId)) continue;
    const set = folderSeriesIds.get(entry.folderId) ?? new Set<number>();
    set.add(sid);
    folderSeriesIds.set(entry.folderId, set);
  }

  const effectiveSeriesId = (entry: ScopedFile): number | null => {
    const direct = anilistSeriesId(entry.file);
    if (direct) return direct;
    const folderSet = folderSeriesIds.get(entry.folderId);
    return folderSet && folderSet.size === 1 ? [...folderSet][0] : null;
  };

  const seriesKeyFor = (entry: ScopedFile): string => {
    const sid = effectiveSeriesId(entry);
    if (sid !== null) return `${entry.sourceId}::anilist:${sid}`;
    if (entry.folderId !== entry.sourceRootId && !isPutioFolderId(entry.folderId)) {
      return `${entry.sourceId}::folder:${entry.folderId}`;
    }
    return `${entry.sourceId}::file:${entry.file.id}`;
  };

  const targetSeriesKey = seriesKeyFor(target);

  if (options.mode === "folder") {
    const folderFiles = sameSource
      .filter(entry => entry.folderId === target.folderId)
      .map(entry => entry.file)
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
    const index = folderFiles.findIndex(file => file.id === id);
    return {
      comic: target.file,
      previous: folderFiles[index - 1],
      next: folderFiles[index + 1],
      folderId: target.folderId,
      seriesKey: targetSeriesKey,
    };
  }

  // Legacy bare-root downloads (no source container, directly at root "0", no AniList metadata)
  // keep natural sibling order so standalone downloaded archives can step next/previous.
  const isBareRoot =
    target.sourceRootId === "0" &&
    target.folderId === "0" &&
    effectiveSeriesId(target) === null;

  const orderedFiles = isBareRoot
    ? sameSource
        .filter(entry => entry.folderId === "0")
        .map(entry => entry.file)
        .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }))
    : sameSource
        .filter(entry => seriesKeyFor(entry) === targetSeriesKey)
        .map(entry => entry.file)
        .sort(compareSeriesFiles);

  const index = orderedFiles.findIndex(file => file.id === id);
  return {
    comic: target.file,
    previous: orderedFiles[index - 1],
    next: orderedFiles[index + 1],
    folderId: target.folderId,
    seriesKey: targetSeriesKey,
  };
}
