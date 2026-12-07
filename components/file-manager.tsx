"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  Folder,
  FolderTree,
  HardDrive,
  LayoutGrid,
  Search,
  Server,
  Settings2,
  Star,
  X,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ContinueCard } from "@/components/continue-card"
import { CoverImage } from "@/components/cover-image"
import { LibraryHeader } from "@/components/library-header"
import { SeriesDetail } from "@/components/series-detail"
import { cn, formatFileSize } from "@/lib/utils"
import { formatFolderTitle, parseComicName } from "@/lib/comic-name"
import { db } from "@/lib/dexieDB"
import type { CatalogSource } from "@/lib/sources"
import type { ContentItem, File as ComicFile, Folder as ComicFolder } from "@/lib/types"
import {
  ALL_SOURCES_ID,
  buildLibraryCatalog,
  coverCandidatesForFile,
  filterLibrarySeries,
  formatSeriesStatus,
  isPutioFolderId,
  isSourceFolder,
  LOCAL_FOLDER_ID,
  LOCAL_SOURCE_ID,
  readLibraryNavState,
  saveLibraryNavState,
  sortLibrarySeries,
  sourceHostFromUrl,
  type LibrarySeries,
  type SeriesSortKey,
  type SortDirection,
} from "@/lib/library-catalog"

interface FileManagerProps {
  data: ContentItem | ContentItem[] | null
  sources?: CatalogSource[]
  className?: string
  lastFolderId?: string
}

type ViewMode = "series" | "folders"
type FolderSortKey = "name" | "size" | "type"

const FOLDER_SORT_OPTIONS: { key: FolderSortKey; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "size", label: "Size" },
  { key: "type", label: "Type" },
]

const isFolder = (item: ContentItem): item is ComicFolder => item.type === "folder"

const toFolderRoot = (data: ContentItem | ContentItem[], localBucketName?: string): ComicFolder => {
  const children = !Array.isArray(data) && isFolder(data) && data.id === "0"
    ? data.children
    : Array.isArray(data)
      ? data
      : [data]

  const sourceFolders = children.filter(isSourceFolder)
  const looseItems = children.filter((item) => !isSourceFolder(item))
  if (sourceFolders.length > 0 && looseItems.length > 0) {
    return {
      id: "0",
      name: "Root",
      type: "folder",
      children: [
        ...sourceFolders,
        {
          id: LOCAL_FOLDER_ID,
          name: localBucketName ?? "Downloaded",
          type: "folder",
          children: looseItems,
        },
      ],
    }
  }
  return { id: "0", name: "Root", type: "folder", children }
}

const buildPathToFolder = (folder: ComicFolder, folderId: string): ComicFolder[] | null => {
  if (folder.id === folderId) return [folder]
  for (const child of folder.children) {
    if (isFolder(child)) {
      const path = buildPathToFolder(child, folderId)
      if (path) return [folder, ...path]
    }
  }
  return null
}

const getFolderTotals = (folder: ComicFolder): { files: number; size: number } => {
  return folder.children.reduce(
    (totals, child) => {
      if (isFolder(child)) {
        const nested = getFolderTotals(child)
        return { files: totals.files + nested.files, size: totals.size + nested.size }
      }
      return { files: totals.files + 1, size: totals.size + (child.size || 0) }
    },
    { files: 0, size: 0 }
  )
}

const pluralize = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`

const compareNames = (a: ContentItem, b: ContentItem) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })

const sortFolderItems = (items: ContentItem[], sortKey: FolderSortKey, sortDirection: SortDirection) => {
  const direction = sortDirection === "asc" ? 1 : -1
  const folderSizes = new Map(
    items.filter(isFolder).map((folder) => [folder.id, getFolderTotals(folder).size])
  )

  const compare = (a: ContentItem, b: ContentItem) => {
    if (isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1

    if (sortKey === "size") {
      const sizeA = isFolder(a) ? folderSizes.get(a.id) || 0 : a.size || 0
      const sizeB = isFolder(b) ? folderSizes.get(b.id) || 0 : b.size || 0
      if (sizeA !== sizeB) return (sizeA - sizeB) * direction
    } else if (sortKey === "type" && !isFolder(a) && !isFolder(b)) {
      const byType = (a.extension || "").localeCompare(b.extension || "")
      if (byType !== 0) return byType * direction
    }
    return compareNames(a, b) * direction
  }

  return [...items].sort(compare)
}

function SortArrow({ direction }: { direction: SortDirection }) {
  const Icon = direction === "asc" ? ArrowUp : ArrowDown
  return <Icon aria-hidden="true" className="size-3" strokeWidth={2.2} />
}

function SortControl<K extends string>({
  options,
  sortKey,
  sortDirection,
  onSort,
}: {
  options: { key: K; label: string }[]
  sortKey: K
  sortDirection: SortDirection
  onSort: (key: K) => void
}) {
  const directionLabel = sortDirection === "asc" ? "ascending" : "descending"
  const activeLabel = options.find((option) => option.key === sortKey)?.label ?? options[0]?.label

  return (
    <>
      <div role="group" aria-label="Sort" className="hidden rounded-[10px] border bg-card p-[3px] sm:flex">
        {options.map(({ key, label }) => {
          const isActive = key === sortKey
          return (
            <button
              key={key}
              type="button"
              aria-pressed={isActive}
              aria-label={isActive ? `Sort by ${label}, ${directionLabel}` : `Sort by ${label}`}
              onClick={() => onSort(key)}
              className={cn(
                "flex min-h-9 items-center justify-center gap-1.5 rounded-[7px] px-3 text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                isActive ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
              {isActive && <SortArrow direction={sortDirection} />}
            </button>
          )
        })}
      </div>

      <div className="sm:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Sort by ${activeLabel}, ${directionLabel}. Change sort`}
            className="flex min-h-10 items-center gap-1.5 rounded-[9px] border bg-card px-3 text-[13px] text-card-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {activeLabel}
            <SortArrow direction={sortDirection} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={sortKey} onValueChange={(value) => onSort(value as K)}>
              {options.map(({ key, label }) => (
                <DropdownMenuRadioItem key={key} value={key} className="min-h-11 gap-3">
                  {label}
                  {key === sortKey && <SortArrow direction={sortDirection} />}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}

function ReadStateIndicator({ file }: { file: ComicFile }) {
  if (file.readStatus === "completed") {
    return (
      <span role="img" aria-label="Read" title="Read" className="flex w-4 shrink-0 justify-center text-read-foreground">
        <Check aria-hidden="true" className="size-4" strokeWidth={2} />
      </span>
    )
  }
  if (file.readStatus === "in_progress") {
    return (
      <span role="img" aria-label="In progress" title="In progress" className="flex w-4 shrink-0 justify-center text-primary">
        <BookOpen aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </span>
    )
  }
  return (
    <span className="flex w-4 shrink-0 justify-center">
      <span role="img" aria-label="Unread" title="Unread" className="size-2 rounded-full bg-primary" />
    </span>
  )
}

function FileRow({ file, sourceUrl }: { file: ComicFile; sourceUrl?: string }) {
  const { number } = parseComicName(file.name, file.extension)
  const showPages = file.readStatus === "in_progress" && !!file.lastPage
  const coverCandidates = useMemo(() => coverCandidatesForFile(file, sourceUrl), [file, sourceUrl])

  return (
    <Link
      href={`/read/${encodeURIComponent(file.id)}`}
      prefetch={false}
      title={file.name}
      className="flex min-h-16 items-center gap-3 px-1 py-2 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 sm:gap-4 sm:px-3"
    >
      {coverCandidates.length > 0 ? (
        <CoverImage
          candidates={coverCandidates}
          accentColor={file.metadata?.series?.coverColor}
          className="h-12 w-8 shrink-0 rounded border"
          iconClassName="size-3.5"
        />
      ) : (
        <span className="min-w-7 shrink-0 font-mono text-sm text-muted-foreground">{number}</span>
      )}
      <span className="flex min-w-0 flex-auto flex-col gap-[3px]">
        <span className="truncate text-[15px] font-medium sm:text-base">{file.name}</span>
        {showPages && (
          <span className="truncate font-mono text-[13px] text-muted-foreground">
            <span className="sr-only">
              Page {file.lastPage}
              {file.totalPages ? ` of ${file.totalPages}` : ""}
            </span>
            <span aria-hidden="true">
              {file.lastPage}
              {file.totalPages ? ` / ${file.totalPages}` : ""}
            </span>
          </span>
        )}
      </span>
      <span className="font-mono text-xs whitespace-nowrap text-muted-foreground sm:text-[13px]">
        {file.size ? formatFileSize(file.size) : "—"}
      </span>
      <ReadStateIndicator file={file} />
    </Link>
  )
}

function FolderRow({
  folder,
  holdsLastRead,
  onOpen,
}: {
  folder: ComicFolder
  holdsLastRead: boolean
  onOpen: (folder: ComicFolder) => void
}) {
  const isSource = isSourceFolder(folder)
  const isLocalVirtual = folder.id === LOCAL_FOLDER_ID
  const isPutio = isPutioFolderId(folder.id)
  const totals = useMemo(() => (isSource || isLocalVirtual ? getFolderTotals(folder) : null), [folder, isSource, isLocalVirtual])
  const host = isSource ? sourceHostFromUrl(folder.sourceUrl) : undefined
  const Icon = isSource ? Server : isLocalVirtual ? HardDrive : isPutio ? Cloud : Folder

  return (
    <button
      type="button"
      title={folder.name}
      aria-label={folder.name}
      onClick={() => onOpen(folder)}
      className="flex min-h-14 w-full items-center gap-3.5 px-1 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 sm:min-h-[60px] sm:gap-4 sm:px-3"
    >
      <Icon
        aria-hidden="true"
        className={cn("size-5 shrink-0", holdsLastRead || isSource ? "text-primary" : "text-muted-foreground")}
        strokeWidth={1.7}
      />
      <span className="flex min-w-0 flex-auto flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] font-medium sm:text-base">{folder.name}</span>
          {isSource && folder.isDefaultSource && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              Default
            </span>
          )}
        </span>
        {(isSource || isLocalVirtual) && (host || totals) && (
          <span className="truncate font-mono text-xs text-muted-foreground">
            {[host, totals ? pluralize(totals.files, "file") : null].filter(Boolean).join(" · ")}
          </span>
        )}
      </span>
      {holdsLastRead && <span className="sr-only">Contains your last-read comic</span>}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
    </button>
  )
}

function SeriesCard({
  series,
  showSourceBadge,
  holdsLastRead,
  onSelect,
}: {
  series: LibrarySeries
  showSourceBadge: boolean
  holdsLastRead: boolean
  onSelect: (series: LibrarySeries) => void
}) {
  const statusLabel = formatSeriesStatus(series.status)
  const isLocalFallback = series.sourceId === LOCAL_SOURCE_ID
  const allRead = series.entries.length > 0 && series.completedCount === series.entries.length
  const hasProgress = series.completedCount > 0 || series.inProgressCount > 0
  const percent =
    series.entries.length > 0
      ? Math.round(((series.completedCount + series.inProgressCount * 0.4) / series.entries.length) * 100)
      : 0

  return (
    <button
      type="button"
      aria-label={series.title}
      title={`${series.title} (${series.sourceName})`}
      onClick={() => onSelect(series)}
      className={cn(
        "group flex flex-col overflow-hidden rounded-2xl border bg-card text-left text-card-foreground outline-none transition-colors hover:border-foreground/25 hover:bg-accent/25 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        holdsLastRead && "border-primary/50"
      )}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-muted">
        <CoverImage
          candidates={series.coverCandidates}
          accentColor={series.coverColor}
          fallbackTitle={series.title}
          className="size-full"
          imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
          iconClassName="size-8"
        />

        {(series.score !== null || series.adult) && (
          <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1">
            {series.score !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground shadow-sm backdrop-blur-sm">
                <Star aria-hidden="true" className="size-3 fill-primary text-primary" />
                {series.score}%
              </span>
            )}
            {series.adult && (
              <span className="rounded-full bg-background/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-destructive shadow-sm backdrop-blur-sm">
                18+
              </span>
            )}
          </div>
        )}

        {hasProgress && (
          <div className="pointer-events-none absolute top-2 right-2">
            {allRead ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-read-surface px-2 py-0.5 text-[11px] font-medium text-read-foreground shadow-sm">
                <Check aria-hidden="true" className="size-3" strokeWidth={2.4} />
                Read
              </span>
            ) : (
              <span className="rounded-full bg-background/85 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground shadow-sm backdrop-blur-sm">
                {series.completedCount}/{series.entries.length}
              </span>
            )}
          </div>
        )}

        {hasProgress && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-background/50">
            <div
              className={cn("h-full", allRead ? "bg-read-foreground" : "bg-primary")}
              style={{ width: `${Math.min(100, percent)}%` }}
            />
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        {(showSourceBadge || series.hasPutio) && (
          <div className="flex flex-wrap items-center gap-1">
            {showSourceBadge && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {isLocalFallback ? (
                  <HardDrive aria-hidden="true" className="size-3 shrink-0" />
                ) : (
                  <Server aria-hidden="true" className="size-3 shrink-0 text-primary" />
                )}
                <span className="truncate">{series.sourceName}</span>
              </span>
            )}
            {series.hasPutio && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                <Cloud aria-hidden="true" className="size-3 shrink-0" />
                put.io
              </span>
            )}
          </div>
        )}

        <div className="line-clamp-2 text-sm font-semibold leading-snug sm:text-[15px]">{series.title}</div>

        {series.creatorLine && (
          <div className="truncate text-xs text-muted-foreground">{series.creatorLine}</div>
        )}

        {series.genres.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-1">
            {series.genres.slice(0, 2).map((genre) => (
              <span
                key={genre}
                className="rounded-md bg-muted/75 px-1.5 py-0.5 text-[10px] text-muted-foreground"
              >
                {genre}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 pt-1.5 font-mono text-[11px] text-muted-foreground">
          <span className="truncate">
            {series.hasSplitVolumes
              ? `${series.volumeCount} ${series.volumeCount === 1 ? "vol" : "vols"} · ${series.entries.length} parts`
              : `${series.entries.length} ${series.entries.length === 1 ? "vol" : "vols"}`}
            {statusLabel ? ` · ${statusLabel}` : ""}
          </span>
          <span className="shrink-0">{series.totalSize ? formatFileSize(series.totalSize) : ""}</span>
        </div>
      </div>
    </button>
  )
}

export function FileManager({ data, sources = [], className, lastFolderId = "0" }: FileManagerProps) {
  const initialNav = useRef(readLibraryNavState())
  const hasUserNavigated = useRef(false)
  const restoredFolderId = useRef<string | null>(initialNav.current ? lastFolderId : null)

  const [viewMode, setViewMode] = useState<ViewMode>(() => initialNav.current?.viewMode ?? "series")
  const [selectedSourceId, setSelectedSourceId] = useState<string>(() => initialNav.current?.sourceId ?? ALL_SOURCES_ID)
  const [selectedSeriesKey, setSelectedSeriesKey] = useState<string | null>(() => initialNav.current?.seriesKey ?? null)
  const [query, setQuery] = useState("")
  const [seriesSortKey, setSeriesSortKey] = useState<SeriesSortKey>("name")
  const [seriesSortDirection, setSeriesSortDirection] = useState<SortDirection>("asc")

  const [currentFolderId, setCurrentFolderId] = useState<string>(() => initialNav.current?.folderId ?? lastFolderId)
  const [folderSortKey, setFolderSortKey] = useState<FolderSortKey>("name")
  const [folderSortDirection, setFolderSortDirection] = useState<SortDirection>("asc")
  const [lastReadId, setLastReadId] = useState<string | null>(null)

  const catalog = useMemo(() => buildLibraryCatalog(data, sources), [data, sources])
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog

  const localBucketName = useMemo(
    () => catalog.sources.find((source) => source.id === LOCAL_SOURCE_ID)?.name,
    [catalog.sources]
  )
  const root = useMemo(() => (data ? toFolderRoot(data, localBucketName) : null), [data, localBucketName])

  // Restore remembered folder once per lastFolderId when no session navigation state exists and the user
  // has not already navigated. Background catalog refreshes never reset the user's open series or folder.
  useEffect(() => {
    if (hasUserNavigated.current) return
    if (restoredFolderId.current === lastFolderId) return
    restoredFolderId.current = lastFolderId

    setCurrentFolderId(lastFolderId)
    if (!lastFolderId || lastFolderId === "0") {
      setSelectedSeriesKey(null)
      return
    }
    if (lastFolderId === LOCAL_FOLDER_ID) {
      setSelectedSourceId(LOCAL_SOURCE_ID)
      setSelectedSeriesKey(null)
      return
    }
    if (lastFolderId.startsWith("source:")) {
      const sourceId = lastFolderId.slice("source:".length)
      if (catalogRef.current.sources.some((source) => source.id === sourceId)) {
        setSelectedSourceId(sourceId)
      }
      setSelectedSeriesKey(null)
      return
    }
    const matchedSeries = catalogRef.current.findSeriesForFolder(lastFolderId)
    if (matchedSeries) {
      setSelectedSeriesKey(matchedSeries.key)
    }
  }, [lastFolderId])

  useEffect(() => {
    if (!data) return
    db.getLastReadComic()
      .then((comicId) => {
        setLastReadId(comicId ?? null)
      })
      .catch((error) => {
        console.error("Failed to get last read comic:", error)
      })
  }, [data])

  const persistNav = (next: {
    viewMode?: ViewMode
    sourceId?: string
    seriesKey?: string | null
    folderId?: string
  }) => {
    saveLibraryNavState({
      viewMode: next.viewMode ?? viewMode,
      sourceId: next.sourceId ?? selectedSourceId,
      seriesKey: next.seriesKey !== undefined ? next.seriesKey : selectedSeriesKey,
      folderId: next.folderId ?? currentFolderId,
    })
  }

  // Keep selectedSourceId valid if a source is removed
  const activeSeriesSourceId = useMemo(() => {
    if (selectedSourceId === ALL_SOURCES_ID) return ALL_SOURCES_ID
    return catalog.sources.some((source) => source.id === selectedSourceId) ? selectedSourceId : ALL_SOURCES_ID
  }, [selectedSourceId, catalog.sources])

  const selectedSeries = useMemo(
    () => (selectedSeriesKey ? catalog.series.find((item) => item.key === selectedSeriesKey) ?? null : null),
    [catalog.series, selectedSeriesKey]
  )

  const lastReadEntry = useMemo(
    () => (lastReadId ? catalog.findEntry(lastReadId) ?? null : null),
    [catalog, lastReadId]
  )
  const lastReadSeriesKey = useMemo(
    () => (lastReadId ? catalog.findSeriesForFile(lastReadId)?.key ?? null : null),
    [catalog, lastReadId]
  )

  const folderPath = useMemo(() => {
    if (!root) return []
    return buildPathToFolder(root, currentFolderId) ?? [root]
  }, [root, currentFolderId])
  const currentFolder = folderPath[folderPath.length - 1]

  const activeFolderSourceId = useMemo(() => {
    const sourceNode = folderPath.find((node) => isSourceFolder(node))
    if (sourceNode) return sourceNode.sourceId ?? sourceNode.id.slice("source:".length)
    if (folderPath.some((node) => node.id === LOCAL_FOLDER_ID)) return LOCAL_SOURCE_ID
    return ALL_SOURCES_ID
  }, [folderPath])

  const activeSourceId = viewMode === "folders" ? activeFolderSourceId : activeSeriesSourceId

  const currentFolderSourceUrl = useMemo(() => {
    const sourceNode = folderPath.find((node) => isSourceFolder(node))
    if (!sourceNode) return undefined
    const sourceId = sourceNode.sourceId ?? sourceNode.id.slice("source:".length)
    const configured = sources.find((s) => s.id === sourceId)
    return sourceNode.sourceUrl ?? configured?.url
  }, [folderPath, sources])

  const sortedFolderItems = useMemo(
    () => (currentFolder ? sortFolderItems(currentFolder.children, folderSortKey, folderSortDirection) : []),
    [currentFolder, folderSortKey, folderSortDirection]
  )

  const folderTotals = useMemo(() => (currentFolder ? getFolderTotals(currentFolder) : null), [currentFolder])

  const effectiveSeriesSortKey: SeriesSortKey =
    seriesSortKey === "score" && !catalog.hasScores ? "name" : seriesSortKey

  const visibleSeries = useMemo(() => {
    const filtered = filterLibrarySeries(catalog.series, { sourceId: activeSeriesSourceId, query })
    return sortLibrarySeries(filtered, effectiveSeriesSortKey, seriesSortDirection)
  }, [catalog.series, activeSeriesSourceId, query, effectiveSeriesSortKey, seriesSortDirection])

  const seriesSortOptions = useMemo<{ key: SeriesSortKey; label: string }[]>(() => {
    const options: { key: SeriesSortKey; label: string }[] = [{ key: "name", label: "Name" }]
    if (catalog.hasScores) options.push({ key: "score", label: "Rating" })
    options.push({ key: "progress", label: "Progress" }, { key: "size", label: "Size" })
    return options
  }, [catalog.hasScores])

  if (!root || !currentFolder || !folderTotals) return null

  const navigateToFolder = (folderId: string) => {
    hasUserNavigated.current = true
    setCurrentFolderId(folderId)
    const derivedSource = folderId.startsWith("source:")
      ? folderId.slice("source:".length)
      : folderId === LOCAL_FOLDER_ID
        ? LOCAL_SOURCE_ID
        : folderId === "0"
          ? ALL_SOURCES_ID
          : selectedSourceId
    setSelectedSourceId(derivedSource)
    persistNav({ folderId, sourceId: derivedSource, seriesKey: null })
    window.scrollTo({ top: 0 })
    void db.setLastFolder(folderId).catch(console.warn)
  }

  const openSeries = (series: LibrarySeries) => {
    hasUserNavigated.current = true
    setSelectedSeriesKey(series.key)
    persistNav({ viewMode: "series", seriesKey: series.key, folderId: series.primaryFolderId })
    window.scrollTo({ top: 0 })
    void db.setLastFolder(series.primaryFolderId).catch(console.warn)
  }

  const selectSource = (sourceId: string) => {
    hasUserNavigated.current = true
    const targetFolder =
      sourceId === ALL_SOURCES_ID
        ? "0"
        : sourceId === LOCAL_SOURCE_ID
          ? (root.children.some((child) => child.id === LOCAL_FOLDER_ID) ? LOCAL_FOLDER_ID : "0")
          : `source:${sourceId}`
    setSelectedSourceId(sourceId)
    setSelectedSeriesKey(null)
    setCurrentFolderId(targetFolder)
    persistNav({ sourceId, seriesKey: null, folderId: targetFolder })
    void db.setLastFolder(targetFolder).catch(console.warn)
  }

  const switchViewMode = (mode: ViewMode) => {
    hasUserNavigated.current = true
    setViewMode(mode)
    if (mode === "folders") {
      const targetFolder =
        selectedSourceId === ALL_SOURCES_ID
          ? currentFolderId
          : selectedSourceId === LOCAL_SOURCE_ID
            ? (root.children.some((child) => child.id === LOCAL_FOLDER_ID) ? LOCAL_FOLDER_ID : "0")
            : currentFolderId === "0"
              ? `source:${selectedSourceId}`
              : currentFolderId
      setCurrentFolderId(targetFolder)
      persistNav({ viewMode: mode, folderId: targetFolder })
    } else {
      persistNav({ viewMode: mode })
    }
  }

  const handleHeaderNavigate = (targetId: string) => {
    if (viewMode === "folders") {
      navigateToFolder(targetId)
      return
    }
    hasUserNavigated.current = true
    if (targetId === "0") {
      setSelectedSeriesKey(null)
      setSelectedSourceId(ALL_SOURCES_ID)
      setCurrentFolderId("0")
      persistNav({ sourceId: ALL_SOURCES_ID, seriesKey: null, folderId: "0" })
      void db.setLastFolder("0").catch(console.warn)
      return
    }
    if (targetId === LOCAL_FOLDER_ID) {
      selectSource(LOCAL_SOURCE_ID)
      return
    }
    if (targetId.startsWith("source:")) {
      selectSource(targetId.slice("source:".length))
      return
    }
    setSelectedSeriesKey(null)
    persistNav({ seriesKey: null })
    void db.setLastFolder("0").catch(console.warn)
  }

  const handleSeriesSort = (key: SeriesSortKey) => {
    if (effectiveSeriesSortKey === key) {
      setSeriesSortDirection(seriesSortDirection === "asc" ? "desc" : "asc")
    } else {
      setSeriesSortKey(key)
      setSeriesSortDirection(key === "score" || key === "size" ? "desc" : "asc")
    }
  }

  const handleFolderSort = (key: FolderSortKey) => {
    if (folderSortKey === key) {
      setFolderSortDirection(folderSortDirection === "asc" ? "desc" : "asc")
    } else {
      setFolderSortKey(key)
      setFolderSortDirection("asc")
    }
  }

  const activeSource = catalog.sources.find((source) => source.id === activeSourceId) ?? null
  const multipleSources = catalog.sources.length > 1
  const showSourceBadgesOnCards =
    multipleSources || catalog.sources.some((source) => !source.isLocalFallback)

  const headerPath =
    viewMode === "folders"
      ? folderPath
      : selectedSeries
        ? [
            { id: "0", name: "Library" },
            ...(selectedSeries.sourceId !== LOCAL_SOURCE_ID || selectedSeries.sourceName !== "Library"
              ? [
                  {
                    id: selectedSeries.sourceId === LOCAL_SOURCE_ID ? LOCAL_FOLDER_ID : `source:${selectedSeries.sourceId}`,
                    name: selectedSeries.sourceName,
                  },
                ]
              : []),
            { id: selectedSeries.key, name: selectedSeries.title },
          ]
        : activeSource && multipleSources
          ? [
              { id: "0", name: "Library" },
              {
                id: activeSource.id === LOCAL_SOURCE_ID ? LOCAL_FOLDER_ID : `source:${activeSource.id}`,
                name: activeSource.name,
              },
            ]
          : [{ id: "0", name: "Library" }]

  const isFolderRoot = folderPath.length === 1
  const isTopLevel = viewMode === "series" ? !selectedSeries : isFolderRoot
  const hasAnySources = sources.length > 0 || catalog.sources.length > 0

  const folderCount = currentFolder.children.filter(isFolder).length
  const directFileCount = currentFolder.children.length - folderCount
  const rootCounts = [
    pluralize(folderCount, "folder"),
    ...(directFileCount > 0 ? [pluralize(directFileCount, "file")] : []),
  ].join(" · ")
  const folderSummary = [
    ...(folderCount > 0 ? [pluralize(folderCount, "folder")] : []),
    pluralize(folderTotals.files, "file"),
    formatFileSize(folderTotals.size),
  ].join(" · ")

  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-[1040px] flex-col px-4 pt-3 pb-8 sm:px-6 sm:pt-7 sm:pb-16",
        isTopLevel ? "gap-6 sm:gap-8" : "gap-6 sm:gap-7",
        className
      )}
    >
      <LibraryHeader path={headerPath} onNavigate={handleHeaderNavigate} />

      {isTopLevel && <h1 className="sr-only">Library</h1>}

      {isTopLevel && lastReadEntry && (
        <ContinueCard
          comic={lastReadEntry.file}
          sourceId={lastReadEntry.sourceId}
          sourceName={lastReadEntry.sourceName}
          sourceUrl={lastReadEntry.sourceUrl}
          isPutio={lastReadEntry.isPutio}
        />
      )}

      {viewMode === "series" && selectedSeries ? (
        <SeriesDetail
          series={selectedSeries}
          lastReadId={lastReadId}
          showSourceBadge={showSourceBadgesOnCards}
        />
      ) : (
        <>
          {(catalog.sources.length > 0 || sources.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div role="group" aria-label="Catalog sources" className="flex flex-wrap items-center gap-1.5">
                {multipleSources && (
                  <button
                    type="button"
                    aria-pressed={activeSourceId === ALL_SOURCES_ID}
                    aria-label="All sources"
                    onClick={() => selectSource(ALL_SOURCES_ID)}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-[13px]",
                      activeSourceId === ALL_SOURCES_ID
                        ? "border-primary/40 bg-primary text-primary-foreground"
                        : "bg-card text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span>All sources</span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "rounded-full px-1.5 py-0.5 font-mono text-[11px] leading-none",
                        activeSourceId === ALL_SOURCES_ID ? "bg-primary-foreground/20" : "bg-muted"
                      )}
                    >
                      {catalog.series.length}
                    </span>
                  </button>
                )}

                {catalog.sources.map((source) => {
                  const isActive = activeSourceId === source.id
                  const Icon = source.isLocalFallback ? HardDrive : Server
                  const tooltip = [
                    source.name,
                    source.host,
                    `${source.seriesCount} series`,
                    pluralize(source.fileCount, "file"),
                  ]
                    .filter(Boolean)
                    .join(" · ")

                  const pillContent = (
                    <>
                      <Icon
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 shrink-0",
                          multipleSources && isActive ? "text-primary-foreground" : "text-primary"
                        )}
                      />
                      <span className="max-w-[180px] truncate">{source.name}</span>
                      {source.isDefault && (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "hidden rounded-full px-1.5 text-[10px] sm:inline",
                            multipleSources && isActive
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          Default
                        </span>
                      )}
                      {source.hasPutio && (
                        <Cloud
                          aria-hidden="true"
                          className={cn(
                            "size-3 shrink-0",
                            multipleSources && isActive ? "text-primary-foreground/85" : "text-muted-foreground"
                          )}
                        />
                      )}
                      <span
                        aria-hidden="true"
                        className={cn(
                          "rounded-full px-1.5 py-0.5 font-mono text-[11px] leading-none",
                          multipleSources && isActive
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        )}
                      >
                        {source.seriesCount}
                      </span>
                    </>
                  )

                  if (!multipleSources) {
                    return (
                      <span
                        key={source.id}
                        title={tooltip}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium text-foreground sm:text-[13px]"
                      >
                        {pillContent}
                      </span>
                    )
                  }

                  return (
                    <button
                      key={source.id}
                      type="button"
                      aria-pressed={isActive}
                      aria-label={source.name}
                      title={tooltip}
                      onClick={() => selectSource(source.id)}
                      className={cn(
                        "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-[13px]",
                        isActive
                          ? "border-primary/40 bg-primary text-primary-foreground"
                          : "bg-card text-foreground hover:bg-accent/50"
                      )}
                    >
                      {pillContent}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center gap-2">
                <div role="group" aria-label="Library view" className="flex rounded-[10px] border bg-card p-[3px]">
                  <button
                    type="button"
                    aria-pressed={viewMode === "series"}
                    aria-label="Series view"
                    onClick={() => switchViewMode("series")}
                    className={cn(
                      "inline-flex min-h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      viewMode === "series" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <LayoutGrid aria-hidden="true" className="size-3.5" />
                    <span>Series</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "folders"}
                    aria-label="Folders view"
                    onClick={() => switchViewMode("folders")}
                    className={cn(
                      "inline-flex min-h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      viewMode === "folders" ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <FolderTree aria-hidden="true" className="size-3.5" />
                    <span>Folders</span>
                  </button>
                </div>

                <Link
                  href="/downloaded"
                  title="Manage catalog sources"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-[10px] border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <Settings2 aria-hidden="true" className="size-3.5" />
                  <span className="hidden sm:inline">Sources</span>
                </Link>
              </div>
            </div>
          )}

          {viewMode === "series" ? (
            <section className="flex flex-col gap-4">
              {catalog.series.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Filter titles, creators, genres, sources…"
                      aria-label="Filter library"
                      className="h-10 w-full rounded-[10px] border bg-card pr-9 pl-9 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    />
                    {query && (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => setQuery("")}
                        className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-muted-foreground sm:text-[13px]">
                      {visibleSeries.length} series
                    </span>
                    <SortControl
                      options={seriesSortOptions}
                      sortKey={effectiveSeriesSortKey}
                      sortDirection={seriesSortDirection}
                      onSort={handleSeriesSort}
                    />
                  </div>
                </div>
              )}

              {visibleSeries.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
                  {visibleSeries.map((series) => (
                    <SeriesCard
                      key={series.key}
                      series={series}
                      showSourceBadge={showSourceBadgesOnCards}
                      holdsLastRead={lastReadSeriesKey === series.key}
                      onSelect={openSeries}
                    />
                  ))}
                </div>
              ) : !hasAnySources ? (
                <div className="flex flex-col items-start gap-4 rounded-2xl border bg-card p-6 text-card-foreground">
                  <div className="flex flex-col gap-1.5">
                    <h2 className="text-base font-semibold sm:text-lg">No catalog sources configured</h2>
                    <p className="text-sm text-muted-foreground">
                      Add a comic server catalog URL in Storage &amp; Sources, or set{" "}
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                        NEXT_PUBLIC_DEFAULT_SOURCES
                      </code>{" "}
                      in your <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">.env</code>.
                    </p>
                  </div>
                  <Link
                    href="/downloaded"
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <Server aria-hidden="true" className="size-4" />
                    Add catalog source
                  </Link>
                </div>
              ) : catalog.series.length > 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border py-12 text-center">
                  <p className="text-sm text-muted-foreground">No series match your current filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("")
                      selectSource(ALL_SOURCES_ID)
                    }}
                    className="rounded-lg border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <p className="border-y py-12 text-center text-sm text-muted-foreground">Your library is empty</p>
              )}
            </section>
          ) : (
            <section className="flex flex-col">
              {isFolderRoot ? (
                <div className="flex flex-wrap items-center justify-between gap-4 pb-3 sm:pb-4">
                  <h2 className="text-[13px] font-medium text-muted-foreground">{rootCounts}</h2>
                  <SortControl
                    options={FOLDER_SORT_OPTIONS}
                    sortKey={folderSortKey}
                    sortDirection={folderSortDirection}
                    onSort={handleFolderSort}
                  />
                </div>
              ) : (
                <div className="flex flex-wrap items-end justify-between gap-4 pb-4 sm:pb-5">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <h1 className="text-2xl font-semibold tracking-[-0.02em] break-words sm:text-[32px] sm:leading-tight">
                      {isSourceFolder(currentFolder) || currentFolder.id === LOCAL_FOLDER_ID
                        ? currentFolder.name
                        : formatFolderTitle(currentFolder.name)}
                    </h1>
                    <div className="font-mono text-xs text-muted-foreground">{folderSummary}</div>
                  </div>
                  <SortControl
                    options={FOLDER_SORT_OPTIONS}
                    sortKey={folderSortKey}
                    sortDirection={folderSortDirection}
                    onSort={handleFolderSort}
                  />
                </div>
              )}

              {sortedFolderItems.length > 0 ? (
                <ul className="divide-y border-y">
                  {sortedFolderItems.map((item) => (
                    <li key={item.id}>
                      {isFolder(item) ? (
                        <FolderRow
                          folder={item}
                          holdsLastRead={!!lastReadEntry?.ancestorFolderIds.includes(item.id)}
                          onOpen={(folder) => navigateToFolder(folder.id)}
                        />
                      ) : (
                        <FileRow file={catalog.findEntry(item.id)?.file ?? item} sourceUrl={currentFolderSourceUrl} />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-y py-12 text-center text-sm text-muted-foreground">
                  {isFolderRoot ? "Your library is empty" : "This folder is empty"}
                </p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}
