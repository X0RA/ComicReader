import type { CatalogSource } from "./sources";
import type {
  BookEdition,
  ComicMetadata,
  ContentItem,
  File,
  SeriesMetadata,
  SeriesStaff,
  VolumeCover,
  VolumeMetadata,
} from "./types";

export const ALL_SOURCES_ID = "__all__";
export const LOCAL_SOURCE_ID = "__local__";
export const LOCAL_FOLDER_ID = "__local_folder__";
export const LIBRARY_NAV_STORAGE_KEY = "comic-reader-library-nav";
export const LIBRARY_ROUTE_CHANGED = "comic-reader-library-route-changed";

export interface LibraryNavState {
  viewMode: "series" | "folders";
  sourceId: string;
  seriesKey: string | null;
  folderId: string;
}

export type LibraryRoute = LibraryNavState;

export function parseLibraryRoute(search: string): { route: LibraryRoute; explicit: boolean } {
  const params = new URLSearchParams(search);
  const explicit =
    params.has("view") || params.has("source") || params.has("series") || params.has("folder");
  const viewMode = params.get("view") === "folders" ? "folders" : "series";
  const sourceId = params.get("source")?.trim() || ALL_SOURCES_ID;
  const seriesKey = viewMode === "series" ? params.get("series")?.trim() || null : null;
  const folderId = params.get("folder")?.trim() || "0";
  return {
    route: { viewMode, sourceId, seriesKey, folderId },
    explicit,
  };
}

export function formatLibraryUrl(route: Partial<LibraryRoute>): string {
  const params = new URLSearchParams();
  const viewMode = route.viewMode === "folders" ? "folders" : "series";
  if (viewMode === "folders") {
    params.set("view", "folders");
    if (route.folderId && route.folderId !== "0") params.set("folder", route.folderId);
  } else {
    if (route.sourceId && route.sourceId !== ALL_SOURCES_ID) params.set("source", route.sourceId);
    if (route.seriesKey) params.set("series", route.seriesKey);
  }
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function navigateLibraryUrl(route: Partial<LibraryRoute>, replace = false): void {
  if (typeof window === "undefined") return;
  const nextUrl = formatLibraryUrl(route);
  const currentUrl = window.location.pathname + window.location.search;
  if (nextUrl === currentUrl) return;
  // Pass null (not window.history.state) so Next.js's patched history methods don't see __NA
  // and skip updating the router's canonical URL.
  if (replace) window.history.replaceState(null, "", nextUrl);
  else window.history.pushState(null, "", nextUrl);
  window.dispatchEvent(new Event(LIBRARY_ROUTE_CHANGED));
}

export interface LibrarySourceInfo {
  id: string;
  name: string;
  url?: string;
  origin?: string;
  host?: string;
  isDefault: boolean;
  isLocalFallback?: boolean;
  fileCount: number;
  seriesCount: number;
  totalSize: number;
  hasRichMetadata: boolean;
  hasPutio: boolean;
}

export interface LibraryEntry {
  file: File;
  sourceId: string;
  sourceName: string;
  sourceUrl?: string;
  sourceOrigin?: string;
  folderId: string;
  ancestorFolderIds: string[];
  folderPath: string[];
  isPutio: boolean;
}

export interface LibraryVolumeGroup {
  key: string;
  volumeLabel: string | null;
  normalizedVolume: string | null;
  isSplitVolume: boolean;
  entries: LibraryEntry[];
  totalSize: number;
  completedCount: number;
  inProgressCount: number;
  nextEntry: LibraryEntry;
  coverCandidates: string[];
  hasPutio: boolean;
}

export interface LibrarySeries {
  key: string;
  sourceId: string;
  sourceName: string;
  sourceUrl?: string;
  sourceOrigin?: string;
  title: string;
  subtitle: string | null;
  metadata: SeriesMetadata | null;
  entries: LibraryEntry[];
  volumeGroups: LibraryVolumeGroup[];
  volumeCount: number;
  hasSplitVolumes: boolean;
  folderIds: string[];
  primaryFolderId: string;
  coverCandidates: string[];
  bannerCandidates: string[];
  coverColor: string | null;
  totalSize: number;
  completedCount: number;
  inProgressCount: number;
  unreadCount: number;
  nextEntry: LibraryEntry;
  hasPutio: boolean;
  hasLocal: boolean;
  hasRichMetadata: boolean;
  genres: string[];
  tags: string[];
  score: number | null;
  status: string | null;
  format: string | null;
  adult: boolean;
  creatorLine: string | null;
  yearRange: string | null;
}

export interface LibraryCatalogView {
  sources: LibrarySourceInfo[];
  series: LibrarySeries[];
  entries: LibraryEntry[];
  hasRichMetadata: boolean;
  hasScores: boolean;
  findEntry: (fileId: string) => LibraryEntry | undefined;
  findSeriesForFolder: (folderId: string) => LibrarySeries | undefined;
  findSeriesForFile: (fileId: string) => LibrarySeries | undefined;
}

export type SeriesSortKey = "name" | "score" | "progress" | "size";
export type SortDirection = "asc" | "desc";

const KNOWN_EXTENSION = /\.(cbz|cbr|cb7|cbt|zip|rar|7z|tar|pdf|epub)$/i;
const BRACKETED_GROUP = /\(([^()]*)\)|\[([^[\]]*)\]|\{([^{}]*)\}/g;
const READABLE_ARCHIVE = /(?:^|\.)(?:cbz|zip)$/i;
const PROXY_ALLOWED_COVER_HOSTS = new Set([
  "s1.anilist.co",
  "s2.anilist.co",
  "s3.anilist.co",
  "s4.anilist.co",
  "uploads.mangadex.org",
  "covers.openlibrary.org",
]);

export function readLibraryNavState(): LibraryNavState | null {
  try {
    const raw = sessionStorage.getItem(LIBRARY_NAV_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const viewMode = record.viewMode === "folders" ? "folders" : "series";
    const sourceId = typeof record.sourceId === "string" && record.sourceId ? record.sourceId : ALL_SOURCES_ID;
    const seriesKey = typeof record.seriesKey === "string" && record.seriesKey ? record.seriesKey : null;
    const folderId = typeof record.folderId === "string" && record.folderId ? record.folderId : "0";
    return { viewMode, sourceId, seriesKey, folderId };
  } catch {
    return null;
  }
}

export function saveLibraryNavState(state: LibraryNavState): void {
  try {
    sessionStorage.setItem(LIBRARY_NAV_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore unavailable storage */
  }
}

export function isReadableArchive(file: Pick<File, "extension" | "name">): boolean {
  return READABLE_ARCHIVE.test(file.extension || file.name);
}

export function isPutioFolderId(id: string): boolean {
  return id === "putio-root" || id.endsWith(":putio-root");
}

export function safeHttpUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    /* ignore invalid URLs */
  }
  return null;
}

export function anilistSeriesUrl(series?: SeriesMetadata | null): string | null {
  if (!series || !Number.isSafeInteger(series.id) || series.id <= 0) return null;
  return `https://anilist.co/manga/${series.id}`;
}

export function malSeriesUrl(series?: SeriesMetadata | null): string | null {
  if (!series || !series.malId || !Number.isSafeInteger(series.malId) || series.malId <= 0) return null;
  return `https://myanimelist.net/manga/${series.malId}`;
}

export function safeEditionLink(edition?: BookEdition | null): { href: string; label: string } | null {
  const trimmed = edition?.url?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "openlibrary.org" || host.endsWith(".openlibrary.org")) {
      return { href: parsed.href, label: "Open Library" };
    }
    return { href: parsed.href, label: parsed.hostname };
  } catch {
    return null;
  }
}

export function sourceOriginFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.origin;
  } catch {
    /* ignore invalid URLs */
  }
  return undefined;
}

export function sourceHostFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.host || undefined;
  } catch {
    return undefined;
  }
}

export function coverProxyUrl(url: string, origin?: string): string | null {
  if (!origin) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    if (!PROXY_ALLOWED_COVER_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return `${origin}/api/covers?url=${encodeURIComponent(parsed.href)}`;
  } catch {
    return null;
  }
}

export function expandCoverUrl(url: unknown, sourceUrl?: string): string[] {
  if (typeof url !== "string") return [];
  const trimmed = url.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return [trimmed];

  let parsed: URL;
  try {
    parsed = sourceUrl ? new URL(trimmed, sourceUrl) : new URL(trimmed);
  } catch {
    return [];
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];

  const resolved = parsed.href;
  const origin = sourceOriginFromUrl(sourceUrl);
  const proxy = coverProxyUrl(resolved, origin);
  // Try the direct HTTPS URL first so we don't fire a failing 401 against authenticated server proxies;
  // keep the server cover proxy as a fallback for allow-listed hosts.
  return proxy ? [resolved, proxy] : [resolved];
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function coverCandidatesForFile(file: File, sourceUrl?: string): string[] {
  const pub = file.metadata?.publication;
  const volCover = pub?.cover?.url ?? null;
  const editionCover = pub?.edition?.cover ?? null;
  const seriesCover = file.metadata?.series?.cover ?? null;

  // Match ComicReaderServer: prefer English Open Library edition cover over non-English MangaDex volume cover.
  const ordered =
    editionCover && pub?.cover?.language !== "en"
      ? [editionCover, volCover, seriesCover]
      : [volCover, editionCover, seriesCover];

  return dedupeStrings(ordered.flatMap((candidate) => expandCoverUrl(candidate, sourceUrl)));
}

export function coverCandidatesForEntry(entry: Pick<LibraryEntry, "file" | "sourceUrl" | "sourceOrigin">): string[] {
  return coverCandidatesForFile(entry.file, entry.sourceUrl ?? entry.sourceOrigin);
}

export function coverCandidatesForSeries(
  series: SeriesMetadata | null,
  entries: LibraryEntry[],
  sourceUrl?: string
): string[] {
  const seen = new Set<string>();
  const add = (urls: string[]) => {
    for (const url of urls) {
      if (url && !seen.has(url)) seen.add(url);
    }
  };
  if (series?.cover) add(expandCoverUrl(series.cover, sourceUrl));
  // Count distinct candidates while scanning so repeated broken covers don't starve later volumes.
  for (const entry of entries) {
    add(coverCandidatesForEntry(entry));
    if (seen.size >= 6) break;
  }
  return [...seen];
}

export function bannerCandidatesForSeries(series: SeriesMetadata | null, sourceUrl?: string): string[] {
  return dedupeStrings(expandCoverUrl(series?.banner, sourceUrl));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asPositiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asString(item)).filter((item): item is string => item !== null);
}

export function normalizeSeriesMetadata(raw: unknown): SeriesMetadata | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asPositiveInt(rec.id);
  if (id === null) return null;

  const titleRec = asRecord(rec.title);
  const staffRaw = Array.isArray(rec.staff) ? rec.staff : [];
  const staff: SeriesStaff[] = [];
  for (const member of staffRaw) {
    const m = asRecord(member);
    if (!m) continue;
    const name = asString(m.name);
    if (!name) continue;
    staff.push({
      name,
      native: asString(m.native),
      role: asString(m.role) ?? "",
    });
  }

  return {
    source: "anilist",
    id,
    malId: asPositiveInt(rec.malId),
    url: asString(rec.url) ?? `https://anilist.co/manga/${id}`,
    title: {
      romaji: asString(titleRec?.romaji),
      english: asString(titleRec?.english),
      native: asString(titleRec?.native),
    },
    synonyms: asStringArray(rec.synonyms),
    description: asString(rec.description),
    format: asString(rec.format),
    status: asString(rec.status),
    country: asString(rec.country),
    adult: Boolean(rec.adult),
    startDate: asString(rec.startDate),
    endDate: asString(rec.endDate),
    volumes: asPositiveInt(rec.volumes),
    chapters: asPositiveInt(rec.chapters),
    genres: asStringArray(rec.genres),
    tags: asStringArray(rec.tags),
    score: asFiniteNumber(rec.score),
    meanScore: asFiniteNumber(rec.meanScore),
    popularity: asFiniteNumber(rec.popularity),
    cover: asString(rec.cover),
    coverColor: asString(rec.coverColor),
    banner: asString(rec.banner),
    staff,
    fetchedAt: asString(rec.fetchedAt) ?? "",
  };
}

function normalizeVolumeCover(raw: unknown): VolumeCover | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const url = asString(rec.url);
  if (!url) return null;
  return {
    volume: asString(rec.volume) ?? "",
    language: asString(rec.language) ?? "",
    url,
    source: asString(rec.source) ?? "",
  };
}

function normalizeBookEdition(raw: unknown): BookEdition | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const title = asString(rec.title);
  const url = asString(rec.url);
  const cover = asString(rec.cover);
  const isbn = asStringArray(rec.isbn);
  const publishers = asStringArray(rec.publishers);
  const published = asString(rec.published);
  const pages = asPositiveInt(rec.pages);
  if (!title && !url && !cover && !isbn.length && !publishers.length && !published && !pages) return null;
  return {
    source: asString(rec.source) ?? "",
    url: url ?? "",
    title: title ?? "",
    volume: asString(rec.volume),
    language: asString(rec.language) ?? "",
    isbn,
    publishers,
    published,
    pages,
    cover,
  };
}

function normalizePublication(raw: unknown): VolumeMetadata | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  return {
    number: asString(rec.number),
    part: asString(rec.part),
    cover: normalizeVolumeCover(rec.cover),
    edition: normalizeBookEdition(rec.edition),
    editionMatch: rec.editionMatch === "suggested" ? "suggested" : "none",
  };
}

export function normalizeComicMetadata(raw: unknown): ComicMetadata | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const series = normalizeSeriesMetadata(rec.series);
  const source =
    rec.source === "anilist" || rec.source === "folder" || rec.source === "filename" || rec.source === "manual"
      ? rec.source
      : series
        ? "anilist"
        : "filename";
  return {
    title: asString(rec.title) ?? "",
    displayName: asString(rec.displayName) ?? "",
    source,
    series,
    tags: asStringArray(rec.tags),
    volume: asString(rec.volume) ?? undefined,
    chapter: asString(rec.chapter) ?? undefined,
    part: asString(rec.part) ?? undefined,
    year: asString(rec.year) ?? undefined,
    language: asString(rec.language) ?? undefined,
    edition: asString(rec.edition) ?? undefined,
    publication: normalizePublication(rec.publication),
  };
}

function formatCleanFolderName(name: string): string {
  const spaced = name.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  if (!spaced) return name;
  if (spaced !== spaced.toLowerCase()) return spaced;
  return spaced.replace(/(^|\s)(\S)/g, (_, gap: string, letter: string) => gap + letter.toUpperCase());
}

function cleanFileTitle(name: string, extension?: string): string {
  let stem = String(name ?? "").trim();
  const extMatch = stem.match(KNOWN_EXTENSION);
  if (extMatch) stem = stem.slice(0, extMatch.index);
  else if (extension && stem.toLowerCase().endsWith(`.${extension.toLowerCase()}`)) {
    stem = stem.slice(0, -(extension.length + 1));
  }
  const stripped = stem
    .replace(BRACKETED_GROUP, " ")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s\-–—_]+|[\s\-–—_]+$/g, "");
  return stripped || stem.trim() || name;
}

export function entryDisplayTitle(file: Pick<File, "name" | "extension" | "displayName" | "metadata">): string {
  return (
    asString(file.displayName) ||
    asString(file.metadata?.displayName) ||
    cleanFileTitle(file.name, file.extension)
  );
}

export function entryIssueLabel(file: File): string | null {
  const volume = file.metadata?.volume ?? file.metadata?.publication?.number ?? undefined;
  const chapter = file.metadata?.chapter;
  const part = file.metadata?.part ?? file.metadata?.publication?.part ?? undefined;
  const parts: string[] = [];
  if (volume) parts.push(`Vol. ${volume}`);
  if (chapter) parts.push(`Ch. ${chapter}`);
  if (part) parts.push(`Part ${part}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function normalizeVolumeRangeKey(value: unknown): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?$/);
  if (!match) return null;
  const start = String(Number(match[1]));
  if (!match[2]) return start;
  const end = String(Number(match[2]));
  return `${start}-${end}`;
}

export function formatSeriesStatus(status?: string | null): string | null {
  if (!status) return null;
  switch (status.toUpperCase()) {
    case "FINISHED": return "Finished";
    case "RELEASING": return "Releasing";
    case "NOT_YET_RELEASED": return "Upcoming";
    case "CANCELLED": return "Cancelled";
    case "HIATUS": return "Hiatus";
    default: return formatCleanFolderName(status.toLowerCase());
  }
}

export function formatSeriesFormat(format?: string | null): string | null {
  if (!format) return null;
  switch (format.toUpperCase()) {
    case "MANGA": return "Manga";
    case "ONE_SHOT": return "One-shot";
    case "NOVEL": return "Light Novel";
    case "MANHWA": return "Manhwa";
    case "MANHUA": return "Manhua";
    default: return formatCleanFolderName(format.toLowerCase());
  }
}

export function formatSeriesYears(
  startDate?: string | null,
  endDate?: string | null,
  status?: string | null
): string | null {
  const start = startDate?.match(/\d{4}/)?.[0] ?? null;
  const end = endDate?.match(/\d{4}/)?.[0] ?? null;
  if (!start && !end) return null;
  if (start && end) return start === end ? start : `${start}–${end}`;
  if (start && status?.toUpperCase() === "RELEASING") return `${start}–present`;
  return start ?? end;
}

export function formatCreators(series?: SeriesMetadata | null): string | null {
  if (!series?.staff?.length) return null;
  const names = dedupeStrings(
    series.staff
      .map((person) => (typeof person?.name === "string" ? person.name.trim() : ""))
      .filter(Boolean)
  );
  if (!names.length) return null;
  return names.slice(0, 3).join(", ");
}

export function cleanDescription(description?: string | null): string {
  if (!description) return "";
  return description
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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

export function compareEntries(a: LibraryEntry, b: LibraryEntry): number {
  const byVol = compareRanges(
    a.file.metadata?.volume ?? a.file.metadata?.publication?.number,
    b.file.metadata?.volume ?? b.file.metadata?.publication?.number
  );
  if (byVol !== 0) return byVol;

  const byChapter = compareRanges(a.file.metadata?.chapter, b.file.metadata?.chapter);
  if (byChapter !== 0) return byChapter;

  const byPart = compareRanges(
    a.file.metadata?.part ?? a.file.metadata?.publication?.part,
    b.file.metadata?.part ?? b.file.metadata?.publication?.part
  );
  if (byPart !== 0) return byPart;

  return a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: "base" });
}

export function groupSeriesEntries(entries: LibraryEntry[]): LibraryVolumeGroup[] {
  const buckets: {
    key: string;
    normalizedVolume: string | null;
    rawVolume: string | null;
    entries: LibraryEntry[];
  }[] = [];
  const byVolKey = new Map<string, (typeof buckets)[number]>();

  for (const entry of entries) {
    const rawVolume = entry.file.metadata?.volume ?? entry.file.metadata?.publication?.number ?? null;
    const normalizedVolume = normalizeVolumeRangeKey(rawVolume);
    if (normalizedVolume) {
      const key = `vol:${normalizedVolume}`;
      const existing = byVolKey.get(key);
      if (existing) {
        existing.entries.push(entry);
        continue;
      }
      const bucket = { key, normalizedVolume, rawVolume, entries: [entry] };
      byVolKey.set(key, bucket);
      buckets.push(bucket);
    } else {
      buckets.push({
        key: `entry:${entry.file.id}`,
        normalizedVolume: null,
        rawVolume: null,
        entries: [entry],
      });
    }
  }

  return buckets.map((bucket) => {
    const hasPart = bucket.entries.some((entry) => !!(entry.file.metadata?.part ?? entry.file.metadata?.publication?.part));
    const isSplitVolume = bucket.normalizedVolume !== null && bucket.entries.length > 1 && hasPart;
    const totalSize = bucket.entries.reduce((sum, entry) => sum + (entry.file.size || 0), 0);
    const completedCount = bucket.entries.filter((entry) => entry.file.readStatus === "completed").length;
    const inProgressCount = bucket.entries.filter((entry) => entry.file.readStatus === "in_progress").length;
    const readable = bucket.entries.filter((entry) => isReadableArchive(entry.file));
    const candidates = readable.length > 0 ? readable : bucket.entries;
    const nextEntry =
      candidates.find((entry) => entry.file.readStatus === "in_progress") ??
      candidates.find((entry) => entry.file.readStatus !== "completed") ??
      candidates[0];
    const seenCovers = new Set<string>();
    for (const entry of bucket.entries) {
      for (const url of coverCandidatesForEntry(entry)) {
        if (url && !seenCovers.has(url)) seenCovers.add(url);
      }
      if (seenCovers.size >= 4) break;
    }

    return {
      key: bucket.key,
      volumeLabel: bucket.rawVolume ? `Vol. ${bucket.rawVolume}` : bucket.normalizedVolume ? `Vol. ${bucket.normalizedVolume}` : null,
      normalizedVolume: bucket.normalizedVolume,
      isSplitVolume,
      entries: bucket.entries,
      totalSize,
      completedCount,
      inProgressCount,
      nextEntry,
      coverCandidates: [...seenCovers],
      hasPutio: bucket.entries.some((entry) => entry.isPutio),
    };
  });
}

function seriesTitleForGroup(
  series: SeriesMetadata | null,
  entries: LibraryEntry[],
  folderName?: string
): { title: string; subtitle: string | null } {
  const first = entries[0];
  const title =
    series?.title?.english?.trim() ||
    series?.title?.romaji?.trim() ||
    first?.file.metadata?.title?.trim() ||
    (folderName ? formatCleanFolderName(folderName) : entryDisplayTitle(first.file));

  let subtitle: string | null = null;
  if (series?.title) {
    const romaji = series.title.romaji?.trim();
    const native = series.title.native?.trim();
    if (romaji && romaji.toLowerCase() !== title.toLowerCase()) {
      subtitle = native && native !== romaji ? `${romaji} · ${native}` : romaji;
    } else if (native && native.toLowerCase() !== title.toLowerCase()) {
      subtitle = native;
    }
  }

  return { title, subtitle };
}

interface SourceBucket {
  id: string;
  name: string;
  url?: string;
  origin?: string;
  host?: string;
  isDefault: boolean;
  isLocalFallback?: boolean;
  rootFolderId: string;
  items: ContentItem[];
}

export function buildLibraryCatalog(
  data: ContentItem | ContentItem[] | null,
  configuredSources: CatalogSource[] = []
): LibraryCatalogView {
  const topItems: ContentItem[] = !data
    ? []
    : Array.isArray(data)
      ? data
      : data.type === "folder" && data.id === "0"
        ? data.children
        : [data];

  const sourceConfigById = new Map<string, CatalogSource>();
  for (const source of configuredSources) sourceConfigById.set(source.id, source);

  const buckets: SourceBucket[] = [];
  const looseItems: ContentItem[] = [];

  for (const item of topItems) {
    if (item.type === "folder" && item.id.startsWith("source:")) {
      const sourceId = item.sourceId ?? item.id.slice("source:".length);
      const configured = sourceConfigById.get(sourceId);
      const url = item.sourceUrl ?? configured?.url;
      buckets.push({
        id: sourceId,
        name: configured?.name ?? item.name,
        url,
        origin: sourceOriginFromUrl(url),
        host: sourceHostFromUrl(url),
        isDefault: item.isDefaultSource ?? configured?.isDefault ?? false,
        rootFolderId: item.id,
        items: item.children,
      });
    } else {
      looseItems.push(item);
    }
  }

  if (looseItems.length > 0) {
    const hasLooseFolders = looseItems.some((item) => item.type === "folder");
    buckets.push({
      id: LOCAL_SOURCE_ID,
      name: buckets.length > 0 ? (hasLooseFolders ? "Saved library" : "Downloaded") : "Library",
      isDefault: false,
      isLocalFallback: true,
      rootFolderId: LOCAL_FOLDER_ID,
      items: looseItems,
    });
  }

  const allEntries: LibraryEntry[] = [];
  const allSeries: LibrarySeries[] = [];
  const sources: LibrarySourceInfo[] = [];
  const entryById = new Map<string, LibraryEntry>();
  const seriesByFileId = new Map<string, LibrarySeries>();
  const seriesByFolderId = new Map<string, LibrarySeries>();

  for (const bucket of buckets) {
    const bucketEntries: LibraryEntry[] = [];
    const folderNamesById = new Map<string, string>();

    const walk = (
      items: ContentItem[],
      parentFolderId: string,
      ancestors: string[],
      folderPath: string[],
      inPutio: boolean
    ) => {
      for (const item of items) {
        if (item.type === "folder") {
          const isPutioRoot = isPutioFolderId(item.id);
          const putio = inPutio || isPutioRoot;
          folderNamesById.set(item.id, item.name);
          walk(
            item.children,
            item.id,
            [...ancestors, item.id],
            isPutioRoot ? folderPath : [...folderPath, item.name],
            putio
          );
        } else {
          const normalizedMeta = normalizeComicMetadata(item.metadata);
          const normalizedDisplayName = asString(item.displayName) ?? undefined;
          const normalizedFile: File =
            normalizedMeta !== item.metadata || normalizedDisplayName !== item.displayName
              ? { ...item, displayName: normalizedDisplayName, metadata: normalizedMeta }
              : item;
          const entry: LibraryEntry = {
            file: normalizedFile,
            sourceId: bucket.id,
            sourceName: bucket.name,
            sourceUrl: bucket.url,
            sourceOrigin: bucket.origin,
            folderId: parentFolderId,
            ancestorFolderIds: ancestors,
            folderPath,
            isPutio: inPutio,
          };
          bucketEntries.push(entry);
          allEntries.push(entry);
          entryById.set(item.id, entry);
        }
      }
    };

    walk(bucket.items, bucket.rootFolderId, [bucket.rootFolderId], [], false);

    // Track folders that map unambiguously to a single AniList series so partially matched folders
    // don't split into two separate series cards.
    const folderAnilistIds = new Map<string, Set<number>>();
    for (const entry of bucketEntries) {
      const seriesId = entry.file.metadata?.series?.id;
      if (!seriesId || entry.folderId === bucket.rootFolderId || isPutioFolderId(entry.folderId)) continue;
      const ids = folderAnilistIds.get(entry.folderId) ?? new Set<number>();
      ids.add(seriesId);
      folderAnilistIds.set(entry.folderId, ids);
    }

    // Group entries inside this source so the same manga in two different sources remains distinct.
    const groups = new Map<string, { entries: LibraryEntry[]; metadata: SeriesMetadata | null; folderName?: string }>();
    for (const entry of bucketEntries) {
      const seriesMeta = entry.file.metadata?.series ?? null;
      let key: string;
      let folderName: string | undefined;

      if (seriesMeta) {
        key = `${bucket.id}::anilist:${seriesMeta.id}`;
      } else if (entry.folderId !== bucket.rootFolderId && !isPutioFolderId(entry.folderId)) {
        const folderSeriesIds = folderAnilistIds.get(entry.folderId);
        if (folderSeriesIds && folderSeriesIds.size === 1) {
          const [onlyAnilistId] = folderSeriesIds;
          key = `${bucket.id}::anilist:${onlyAnilistId}`;
        } else {
          key = `${bucket.id}::folder:${entry.folderId}`;
          folderName = folderNamesById.get(entry.folderId);
        }
      } else {
        key = `${bucket.id}::file:${entry.file.id}`;
      }

      const existing = groups.get(key);
      if (existing) {
        existing.entries.push(entry);
        if (!existing.metadata && seriesMeta) existing.metadata = seriesMeta;
      } else {
        groups.set(key, { entries: [entry], metadata: seriesMeta, folderName });
      }
    }

    let bucketSeriesCount = 0;
    let bucketTotalSize = 0;
    let bucketHasRich = false;
    let bucketHasPutio = false;

    for (const [key, group] of groups.entries()) {
      const sortedEntries = [...group.entries].sort(compareEntries);
      const { title, subtitle } = seriesTitleForGroup(group.metadata, sortedEntries, group.folderName);

      let totalSize = 0;
      let completedCount = 0;
      let inProgressCount = 0;
      let unreadCount = 0;
      let hasPutio = false;
      let hasLocal = false;
      const folderIdSet = new Set<string>();
      const tagSet = new Set<string>(group.metadata?.tags ?? []);

      for (const entry of sortedEntries) {
        totalSize += entry.file.size || 0;
        if (entry.file.readStatus === "completed") completedCount++;
        else if (entry.file.readStatus === "in_progress") inProgressCount++;
        else unreadCount++;

        if (entry.isPutio) hasPutio = true;
        else hasLocal = true;

        if (entry.folderId !== bucket.rootFolderId && !isPutioFolderId(entry.folderId)) {
          folderIdSet.add(entry.folderId);
        }
        for (const tag of entry.file.metadata?.tags ?? []) tagSet.add(tag);
      }

      const readableEntries = sortedEntries.filter((entry) => isReadableArchive(entry.file));
      const candidateNext = readableEntries.length > 0 ? readableEntries : sortedEntries;
      const nextEntry =
        candidateNext.find((entry) => entry.file.readStatus === "in_progress") ??
        candidateNext.find((entry) => entry.file.readStatus !== "completed") ??
        candidateNext[0];

      const folderIds = [...folderIdSet];
      const primaryFolderId = folderIds[0] ?? bucket.rootFolderId;
      const hasRich = !!group.metadata || sortedEntries.some((entry) => !!entry.file.metadata);
      const volumeGroups = groupSeriesEntries(sortedEntries);
      const hasSplitVolumes = volumeGroups.some((vol) => vol.isSplitVolume);

      const seriesItem: LibrarySeries = {
        key,
        sourceId: bucket.id,
        sourceName: bucket.name,
        sourceUrl: bucket.url,
        sourceOrigin: bucket.origin,
        title,
        subtitle,
        metadata: group.metadata,
        entries: sortedEntries,
        volumeGroups,
        volumeCount: volumeGroups.length,
        hasSplitVolumes,
        folderIds,
        primaryFolderId,
        coverCandidates: coverCandidatesForSeries(group.metadata, sortedEntries, bucket.url ?? bucket.origin),
        bannerCandidates: bannerCandidatesForSeries(group.metadata, bucket.url ?? bucket.origin),
        coverColor: group.metadata?.coverColor ?? null,
        totalSize,
        completedCount,
        inProgressCount,
        unreadCount,
        nextEntry,
        hasPutio,
        hasLocal,
        hasRichMetadata: hasRich,
        genres: group.metadata?.genres ?? [],
        tags: [...tagSet],
        score: group.metadata?.score ?? group.metadata?.meanScore ?? null,
        status: group.metadata?.status ?? null,
        format: group.metadata?.format ?? null,
        adult: !!group.metadata?.adult,
        creatorLine: formatCreators(group.metadata),
        yearRange: formatSeriesYears(group.metadata?.startDate, group.metadata?.endDate, group.metadata?.status),
      };

      allSeries.push(seriesItem);
      bucketSeriesCount++;
      bucketTotalSize += totalSize;
      if (hasRich) bucketHasRich = true;
      if (hasPutio) bucketHasPutio = true;

      for (const entry of sortedEntries) seriesByFileId.set(entry.file.id, seriesItem);
      for (const folderId of folderIds) {
        if (!seriesByFolderId.has(folderId)) seriesByFolderId.set(folderId, seriesItem);
      }
    }

    sources.push({
      id: bucket.id,
      name: bucket.name,
      url: bucket.url,
      origin: bucket.origin,
      host: bucket.host,
      isDefault: bucket.isDefault,
      isLocalFallback: bucket.isLocalFallback,
      fileCount: bucketEntries.length,
      seriesCount: bucketSeriesCount,
      totalSize: bucketTotalSize,
      hasRichMetadata: bucketHasRich,
      hasPutio: bucketHasPutio,
    });
  }

  return {
    sources,
    series: allSeries,
    entries: allEntries,
    hasRichMetadata: allSeries.some((item) => item.hasRichMetadata),
    hasScores: allSeries.some((item) => item.score !== null),
    findEntry: (fileId) => entryById.get(fileId),
    findSeriesForFolder: (folderId) => seriesByFolderId.get(folderId),
    findSeriesForFile: (fileId) => seriesByFileId.get(fileId),
  };
}

export function matchesSeriesQuery(series: LibrarySeries, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  const haystack: string[] = [
    series.title,
    series.subtitle ?? "",
    series.sourceName,
    series.creatorLine ?? "",
    ...series.genres,
    ...series.tags,
    ...(series.metadata?.synonyms ?? []),
    ...(series.metadata?.staff?.map((member) => member.name) ?? []),
  ];

  for (const text of haystack) {
    if (text && text.toLowerCase().includes(query)) return true;
  }

  const matchesPutioQuery = query === "put.io" || query === "putio" || (query.length >= 3 && "put.io".includes(query));
  for (const entry of series.entries) {
    if (entry.file.name.toLowerCase().includes(query)) return true;
    if (typeof entry.file.displayName === "string" && entry.file.displayName.toLowerCase().includes(query)) return true;
    if (entry.isPutio && matchesPutioQuery) return true;
    if (entry.folderPath.some((segment) => segment.toLowerCase().includes(query))) return true;
  }

  return false;
}

export function filterLibrarySeries(
  series: LibrarySeries[],
  options: { sourceId: string; query: string }
): LibrarySeries[] {
  return series.filter((item) => {
    if (options.sourceId !== ALL_SOURCES_ID && item.sourceId !== options.sourceId) return false;
    return matchesSeriesQuery(item, options.query);
  });
}

function progressRank(series: LibrarySeries): number {
  if (series.inProgressCount > 0) return 0;
  if (series.unreadCount > 0) return 1;
  return 2;
}

export function sortLibrarySeries(
  series: LibrarySeries[],
  sortKey: SeriesSortKey,
  direction: SortDirection
): LibrarySeries[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...series].sort((a, b) => {
    if (sortKey === "score") {
      const scoreA = a.score ?? -1;
      const scoreB = b.score ?? -1;
      if (scoreA !== scoreB) return (scoreA - scoreB) * factor;
    } else if (sortKey === "size") {
      if (a.totalSize !== b.totalSize) return (a.totalSize - b.totalSize) * factor;
    } else if (sortKey === "progress") {
      const rankA = progressRank(a);
      const rankB = progressRank(b);
      if (rankA !== rankB) return (rankA - rankB) * factor;
      const ratioA = a.entries.length > 0 ? a.completedCount / a.entries.length : 0;
      const ratioB = b.entries.length > 0 ? b.completedCount / b.entries.length : 0;
      if (ratioA !== ratioB) return (ratioA - ratioB) * factor;
    }

    const byTitle = a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
    if (byTitle !== 0) return byTitle * factor;
    return a.sourceName.localeCompare(b.sourceName, undefined, { numeric: true, sensitivity: "base" });
  });
}

export function isSourceFolder(item: ContentItem): boolean {
  return item.type === "folder" && item.id.startsWith("source:");
}
