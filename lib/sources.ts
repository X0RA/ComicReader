import type { ContentItem } from "./types";

export const SOURCES_KEY = "comic-reader-sources";
export const LEGACY_SOURCE_IDS_KEY = "comic-reader-legacy-source-ids";
export const SOURCES_CHANGED = "comic-reader-sources-changed";
export const DEFAULT_SOURCE_ID = "default";

export interface CatalogSource {
  id: string;
  name: string;
  url: string;
  isDefault?: boolean;
}

export function normalizeSourceUrl(input: string): string {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error("Enter a full URL, like https://example.com/contents.json."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http and https URLs are supported.");
  return url.href;
}

/** Deterministic 128-bit ID for a catalog URL so source IDs match across devices and re-adds. */
export function sourceIdForUrl(input: string): string {
  const bytes = new TextEncoder().encode(normalizeSourceUrl(input));
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  return seeds.map((seed, index) => {
    let hash = seed >>> 0;
    for (const byte of bytes) hash = Math.imul(hash ^ ((byte + index * 31) & 0xff), 0x01000193) >>> 0;
    return hash.toString(16).padStart(8, "0");
  }).join("");
}

const VALID_SOURCE_ID = /^[A-Za-z0-9_-]+$/;
const RESERVED_SOURCE_IDS = new Set(["__all__", "__local__"]);

function isValidSourceId(id: string): boolean {
  return VALID_SOURCE_ID.test(id) && !RESERVED_SOURCE_IDS.has(id);
}

/** Parse NEXT_PUBLIC_DEFAULT_SOURCES (JSON array of URL strings or { name, url, id? } objects). */
export function parseDefaultSources(raw: string | undefined): CatalogSource[] {
  let trimmed = raw?.trim();
  if (!trimmed) return [];
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    const unwrapped = trimmed.slice(1, -1).trim();
    if (unwrapped.startsWith("[")) trimmed = unwrapped;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    console.warn("Ignoring invalid NEXT_PUBLIC_DEFAULT_SOURCES: expected a JSON array.");
    return [];
  }
  if (!Array.isArray(parsed)) {
    console.warn("Ignoring invalid NEXT_PUBLIC_DEFAULT_SOURCES: expected a JSON array.");
    return [];
  }
  const result: CatalogSource[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  for (const entry of parsed) {
    let rawUrl: unknown;
    let rawName: unknown;
    let rawId: unknown;
    if (typeof entry === "string") {
      rawUrl = entry;
    } else if (entry && typeof entry === "object") {
      rawUrl = (entry as { url?: unknown }).url;
      rawName = (entry as { name?: unknown }).name;
      rawId = (entry as { id?: unknown }).id;
    } else {
      continue;
    }
    if (typeof rawUrl !== "string" || !rawUrl.trim()) continue;
    let href: string;
    try { href = normalizeSourceUrl(rawUrl); } catch { continue; }
    if (seenUrls.has(href)) continue;
    let id = sourceIdForUrl(href);
    if (typeof rawId === "string" && rawId.trim()) {
      const candidate = rawId.trim();
      if (isValidSourceId(candidate)) id = candidate;
      else console.warn(`Ignoring invalid source id "${candidate}" in NEXT_PUBLIC_DEFAULT_SOURCES; using URL hash instead.`);
    }
    if (seenIds.has(id)) continue;
    const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : new URL(href).hostname;
    seenIds.add(id);
    seenUrls.add(href);
    result.push({ id, name, url: href, isDefault: true });
  }
  return result;
}

export function getDefaultSources(): CatalogSource[] {
  // Next.js inlines process.env.NEXT_PUBLIC_DEFAULT_SOURCES; esbuild defines it for the offline bundle.
  // Guard with try/catch so browser bundles without a process shim fall back cleanly.
  let raw: string | undefined;
  try {
    raw = process.env.NEXT_PUBLIC_DEFAULT_SOURCES;
  } catch {
    raw = undefined;
  }
  return parseDefaultSources(raw);
}

/** Default sources from .env come first and cannot be removed; extra sources are saved on this device. */
export function getSources(defaults = getDefaultSources()): CatalogSource[] {
  const legacyByUrl = readLegacySourceIds();
  const savedRows: { id: string; name: string; url: string }[] = [];
  const savedIdByUrl = new Map<string, string>();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SOURCES_KEY) ?? "[]");
    if (Array.isArray(saved)) for (const row of saved) {
      if (!row || typeof row.id !== "string" || typeof row.name !== "string" || typeof row.url !== "string") continue;
      let href: string;
      try { href = normalizeSourceUrl(row.url); } catch { href = row.url; }
      savedRows.push({ id: row.id, name: row.name, url: href });
      if (!savedIdByUrl.has(href)) savedIdByUrl.set(href, row.id);
    }
  } catch { /* Corrupt or unavailable storage falls back to configured default sources. */ }
  const result: CatalogSource[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();

  for (const source of defaults) {
    let href = source.url;
    try { href = normalizeSourceUrl(source.url); } catch { /* keep given url */ }
    let id = source.id;
    // If an existing user-added source with a legacy random ID is promoted to .env without an explicit ID,
    // keep its legacy ID so existing progress, bookmarks, and downloads stay attached.
    try {
      const existingId = savedIdByUrl.get(href) ?? legacyByUrl[href];
      if (existingId && id === sourceIdForUrl(href) && isValidSourceId(existingId) && !seenIds.has(existingId)) {
        id = existingId;
      }
    } catch { /* ignore */ }
    if (seenIds.has(id) || seenUrls.has(href)) continue;
    seenIds.add(id);
    seenUrls.add(href);
    result.push({ ...source, id, url: href, isDefault: true });
  }

  for (const row of savedRows) {
    if (seenIds.has(row.id) || seenUrls.has(row.url)) continue;
    seenIds.add(row.id);
    seenUrls.add(row.url);
    result.push({ id: row.id, name: row.name, url: row.url, isDefault: false });
  }
  return result;
}

export function saveSources(sources: CatalogSource[], defaults = getDefaultSources()) {
  const defaultIds = new Set(defaults.map(source => source.id));
  const defaultUrls = new Set(defaults.map(source => source.url));
  const rememberIfPromoted = (source: CatalogSource) => {
    try {
      const href = normalizeSourceUrl(source.url);
      if (defaultUrls.has(href) && source.id !== sourceIdForUrl(href)) {
        rememberLegacySourceId({ ...source, url: href });
      }
    } catch { /* ignore invalid URL */ }
  };
  try {
    const previous: unknown = JSON.parse(localStorage.getItem(SOURCES_KEY) ?? "[]");
    if (Array.isArray(previous)) {
      for (const row of previous) {
        if (row && typeof row.id === "string" && typeof row.name === "string" && typeof row.url === "string") {
          rememberIfPromoted(row);
        }
      }
    }
  } catch { /* ignore unreadable storage */ }
  for (const source of sources) rememberIfPromoted(source);

  const extra = sources.filter(source => {
    if (source.isDefault || defaultIds.has(source.id)) return false;
    try { return !defaultUrls.has(normalizeSourceUrl(source.url)); } catch { return true; }
  }).map(({ id, name, url }) => ({ id, name, url }));
  localStorage.setItem(SOURCES_KEY, JSON.stringify(extra));
  window.dispatchEvent(new Event(SOURCES_CHANGED));
}

export function clearLegacySourceIds() {
  try { localStorage.removeItem(LEGACY_SOURCE_IDS_KEY); } catch { /* ignore */ }
}

function readLegacySourceIds(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LEGACY_SOURCE_IDS_KEY) ?? "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const entries: Record<string, string> = {};
      for (const [url, id] of Object.entries(raw)) if (typeof id === "string" && id.trim() && id !== DEFAULT_SOURCE_ID) entries[url] = id;
      return entries;
    }
  } catch { /* ignore */ }
  return {};
}

export function rememberLegacySourceId(source: CatalogSource) {
  if (source.id === DEFAULT_SOURCE_ID) return;
  try {
    const href = normalizeSourceUrl(source.url);
    if (source.id === sourceIdForUrl(href)) return;
    const saved = readLegacySourceIds();
    saved[href] = source.id;
    localStorage.setItem(LEGACY_SOURCE_IDS_KEY, JSON.stringify(saved));
  } catch { /* ignore */ }
}

export function resolveSourceIdForUrl(input: string): string {
  const href = normalizeSourceUrl(input);
  return readLegacySourceIds()[href] ?? sourceIdForUrl(href);
}

export function getLegacySourceMappings(): CatalogSource[] {
  const result: CatalogSource[] = [];
  for (const [url, id] of Object.entries(readLegacySourceIds())) {
    try {
      const normalized = normalizeSourceUrl(url);
      result.push({ id, name: new URL(normalized).hostname, url: normalized });
    } catch { /* ignore */ }
  }
  return result;
}

/** Accepts a plain item array, a root folder with children, or a { content: [...] } wrapper. */
export function parseCatalog(raw: unknown): ContentItem[] {
  const root = raw as { type?: unknown; children?: unknown; content?: unknown } | null;
  const items = Array.isArray(raw) ? raw : root?.type === "folder" ? root.children : root?.content;
  const ids = new Set<string>();
  function validate(value: unknown): asserts value is ContentItem[] {
    if (!Array.isArray(value)) throw new Error("This doesn't look like a comic catalog.");
    for (const item of value) {
      if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id.trim() || [".", ".."].includes(item.id)
        || typeof item.name !== "string" || !item.name.trim() || ids.has(item.id)) {
        throw new Error("Every catalog entry needs a unique string ID and a name.");
      }
      ids.add(item.id);
      if (item.type === "folder") validate(item.children);
      else if (item.type !== "file" || typeof item.link !== "string" || !item.link.trim()
        || typeof item.extension !== "string" || !item.extension.trim()) {
        throw new Error("Every comic needs a file type, link, and extension.");
      } else if (item.size !== undefined && (!Number.isSafeInteger(item.size) || item.size < 0)) {
        throw new Error("Comic sizes must be nonnegative whole bytes.");
      }
    }
  }
  validate(items);
  return items;
}

export async function fetchCatalog(source: CatalogSource, timeoutMs = 15000): Promise<ContentItem[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Revalidate via ETag so edits show up immediately. The deadline covers the body too.
    const response = await fetch(source.url, { cache: "no-cache", signal: controller.signal });
    if (!response.ok) throw new Error(`The catalog returned HTTP ${response.status}.`);
    let raw: unknown;
    try { raw = await response.json(); } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error("The catalog isn't valid JSON.");
    }
    return resolveLinks(parseCatalog(raw), response.url || source.url);
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The catalog took too long to respond. Please try again.");
    throw error;
  } finally { clearTimeout(timeout); }
}

function resolveOptionalMediaUrl(value: unknown, base: string): string | null | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return trimmed;
  try {
    const resolved = new URL(trimmed, base);
    if (resolved.protocol === "http:" || resolved.protocol === "https:") return resolved.href;
  } catch { /* ignore malformed optional cover URL */ }
  return undefined;
}

function resolveLinks(items: ContentItem[], base: string): ContentItem[] {
  for (const item of items) {
    if (item.type === "folder") resolveLinks(item.children, base);
    else {
      const url = new URL(item.link, base);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Comic links must use http or https.");
      item.link = url.href;
      const meta = item.metadata as unknown as Record<string, unknown> | undefined;
      if (meta && typeof meta === "object" && !Array.isArray(meta)) {
        const series = meta.series as Record<string, unknown> | null | undefined;
        if (series && typeof series === "object" && !Array.isArray(series)) {
          const cover = resolveOptionalMediaUrl(series.cover, base);
          if (cover !== undefined) series.cover = cover;
          const banner = resolveOptionalMediaUrl(series.banner, base);
          if (banner !== undefined) series.banner = banner;
        }
        const pub = meta.publication as Record<string, unknown> | null | undefined;
        if (pub && typeof pub === "object" && !Array.isArray(pub)) {
          const volCover = pub.cover as Record<string, unknown> | null | undefined;
          if (volCover && typeof volCover === "object" && !Array.isArray(volCover)) {
            const cover = resolveOptionalMediaUrl(volCover.url, base);
            if (cover !== undefined) volCover.url = cover;
          }
          const edition = pub.edition as Record<string, unknown> | null | undefined;
          if (edition && typeof edition === "object" && !Array.isArray(edition)) {
            const cover = resolveOptionalMediaUrl(edition.cover, base);
            if (cover !== undefined) edition.cover = cover;
          }
        }
      }
    }
  }
  return items;
}

/** Hide removed sources even when a stale refresh or an offline cache still contains them. */
export function filterActiveSources(items: ContentItem[], sources = getSources()): ContentItem[] {
  const active = new Set(sources.map(source => `source:${source.id}`));
  return items.filter(item => !item.id.startsWith("source:") || active.has(item.id));
}

function prefixIds(items: ContentItem[], prefix: string): ContentItem[] {
  return items.map(item => item.type === "folder"
    ? { ...item, id: `${prefix}${item.id}`, children: prefixIds(item.children, prefix) }
    : { ...item, id: `${prefix}${item.id}` });
}

/**
 * Each catalog source becomes a top-level source container with explicit source metadata so the
 * library can cleanly distinguish between sources. A source with id "default" keeps unprefixed
 * child IDs for backwards compatibility with legacy bookmarks and reading progress.
 */
export function mergeCatalogs(catalogs: { source: CatalogSource; items: ContentItem[] }[]): ContentItem[] {
  return catalogs.map(({ source, items }) => ({
    id: `source:${source.id}`,
    name: source.name,
    type: "folder",
    sourceId: source.id,
    sourceUrl: source.url,
    isDefaultSource: !!source.isDefault,
    children: source.id === DEFAULT_SOURCE_ID ? items : prefixIds(items, `${source.id}:`),
  }));
}
