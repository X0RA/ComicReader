"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Cloud, HardDrive, Play, Server } from "lucide-react"
import { CoverImage } from "@/components/cover-image"
import { getComicDownloadStatus } from "@/lib/downloads"
import {
  coverCandidatesForFile,
  entryDisplayTitle,
  LOCAL_SOURCE_ID,
} from "@/lib/library-catalog"
import type { ComicMetadata, File } from "@/lib/types"

function useCachedCover(comicId: string) {
  const [cover, setCover] = useState<{ id: string; url?: string }>()
  useEffect(() => {
    let active = true
    void getComicDownloadStatus(comicId).then(row => {
      if (active) setCover({ id: comicId, url: row?.status === "completed" ? row.coverThumbnail : undefined })
    }).catch(console.warn)
    return () => { active = false }
  }, [comicId])
  return cover?.id === comicId ? cover.url : undefined
}

interface ContinueCardProps {
  comic: {
    id: string
    name: string
    extension?: string
    lastPage?: number
    totalPages?: number
    displayName?: string
    metadata?: ComicMetadata
  }
  sourceId?: string
  sourceName?: string
  sourceUrl?: string
  isPutio?: boolean
}

export function ContinueCard({ comic, sourceId, sourceName, sourceUrl, isPutio }: ContinueCardProps) {
  const cachedCover = useCachedCover(comic.id)
  const displayTitle = entryDisplayTitle(comic as File)
  const page = comic.lastPage ?? 0
  const total = comic.totalPages ?? 0
  const percent = total > 0 ? Math.min(100, (page / total) * 100) : 0

  const coverCandidates = useMemo(() => {
    const remote = coverCandidatesForFile(comic as File, sourceUrl)
    return cachedCover ? [cachedCover, ...remote.filter(url => url !== cachedCover)] : remote
  }, [cachedCover, comic, sourceUrl])

  const progressLabel = total > 0 ? `${page} / ${total}` : page > 0 ? `Page ${page}` : "Not started"
  const spokenProgress = total > 0 ? `page ${page} of ${total}` : page > 0 ? `page ${page}` : "not started"
  const isLocalFallback = sourceId === LOCAL_SOURCE_ID
  const showSource = !!sourceName && !(isLocalFallback && sourceName === "Library")

  return (
    <Link
      href={`/read/${encodeURIComponent(comic.id)}`}
      prefetch={false}
      title={comic.name}
      aria-label={`Continue reading ${displayTitle}, ${spokenProgress}`}
      className="flex items-center gap-3.5 rounded-2xl border bg-card p-3 text-card-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:gap-5 sm:p-4"
    >
      <CoverImage
        candidates={coverCandidates}
        accentColor={comic.metadata?.series?.coverColor}
        className="h-[72px] w-12 shrink-0 rounded-md sm:h-[92px] sm:w-16"
        iconClassName="size-5 sm:size-6"
      />

      <div className="flex min-w-0 flex-auto flex-col gap-2 sm:gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium tracking-[0.08em] text-primary uppercase sm:text-xs">Continue</span>
          {showSource && (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {isPutio ? (
                <Cloud aria-hidden="true" className="size-3" />
              ) : isLocalFallback ? (
                <HardDrive aria-hidden="true" className="size-3" />
              ) : (
                <Server aria-hidden="true" className="size-3" />
              )}
              <span className="max-w-[160px] truncate">{sourceName}{isPutio ? " · put.io" : ""}</span>
            </span>
          )}
        </div>
        <div className="truncate text-base font-semibold sm:text-xl sm:tracking-[-0.01em]">{displayTitle}</div>
        <div className="flex items-center gap-2.5 sm:gap-3">
          {total > 0 && (
            <div className="h-[3px] flex-auto overflow-hidden rounded-full bg-muted sm:max-w-[280px]">
              <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
          )}
          <span className="font-mono text-[11px] whitespace-nowrap text-muted-foreground sm:text-xs">
            {progressLabel}
          </span>
        </div>
      </div>

      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground sm:size-12"
      >
        <Play className="size-4 fill-current sm:size-[18px]" strokeWidth={0} />
      </span>
    </Link>
  )
}
