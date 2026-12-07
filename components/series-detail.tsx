"use client"

import { useState } from "react"
import Link from "next/link"
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  ExternalLink,
  HardDrive,
  Info,
  Play,
  Server,
  Star,
} from "lucide-react"
import { CoverImage } from "@/components/cover-image"
import { cn, formatFileSize } from "@/lib/utils"
import { parseComicName } from "@/lib/comic-name"
import {
  anilistSeriesUrl,
  cleanDescription,
  coverCandidatesForEntry,
  entryDisplayTitle,
  entryIssueLabel,
  formatSeriesFormat,
  formatSeriesStatus,
  isReadableArchive,
  LOCAL_SOURCE_ID,
  malSeriesUrl,
  safeEditionLink,
  type LibraryEntry,
  type LibrarySeries,
} from "@/lib/library-catalog"

function ReadStateIndicator({ entry }: { entry: LibraryEntry }) {
  const { readStatus } = entry.file
  if (readStatus === "completed") {
    return (
      <span role="img" aria-label="Read" title="Read" className="flex w-5 shrink-0 justify-center text-read-foreground">
        <Check aria-hidden="true" className="size-4" strokeWidth={2.2} />
      </span>
    )
  }
  if (readStatus === "in_progress") {
    return (
      <span role="img" aria-label="In progress" title="In progress" className="flex w-5 shrink-0 justify-center text-primary">
        <BookOpen aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </span>
    )
  }
  return (
    <span className="flex w-5 shrink-0 justify-center">
      <span role="img" aria-label="Unread" title="Unread" className="size-2 rounded-full bg-primary" />
    </span>
  )
}

function VolumeRow({ entry, isLastRead }: { entry: LibraryEntry; isLastRead: boolean }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const { file } = entry
  const parsed = parseComicName(file.name, file.extension)
  const title = entryDisplayTitle(file)
  const issueLabel = entryIssueLabel(file)
  const publication = file.metadata?.publication
  const edition = publication?.edition ?? null
  const editionLink = safeEditionLink(edition)
  const isSuggestedEdition = !!edition && publication?.editionMatch === "suggested"
  const readable = isReadableArchive(file)
  const showPages = file.readStatus === "in_progress" && !!file.lastPage
  const coverCandidates = coverCandidatesForEntry(entry)

  const subtitleParts: string[] = []
  if (edition?.title && edition.title.toLowerCase() !== title.toLowerCase()) {
    subtitleParts.push(edition.title)
  }
  if (edition?.publishers?.[0]) subtitleParts.push(edition.publishers[0])
  if (edition?.published || file.metadata?.year) subtitleParts.push(edition?.published ?? file.metadata?.year ?? "")
  if (edition?.pages && edition.pages > 0) subtitleParts.push(`${edition.pages} pp`)
  if (!subtitleParts.length && parsed.metadata) subtitleParts.push(parsed.metadata)
  else if (parsed.format) subtitleParts.push(parsed.format)

  const hasExtraDetails =
    !!edition ||
    !!file.metadata?.language ||
    !!file.metadata?.edition ||
    (file.metadata?.tags?.length ?? 0) > 0

  const rowContent = (
    <>
      <CoverImage
        candidates={coverCandidates}
        accentColor={file.metadata?.series?.coverColor}
        className="h-14 w-10 shrink-0 rounded-md border sm:h-16 sm:w-11"
        iconClassName="size-4"
      />

      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[15px] font-medium sm:text-base">{title}</span>
          {issueLabel && !title.toLowerCase().includes(issueLabel.toLowerCase()) && (
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              {issueLabel}
            </span>
          )}
          {entry.isPutio && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              <Cloud aria-hidden="true" className="size-3" />
              put.io
            </span>
          )}
          {!readable && (
            <span className="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              Unsupported ({parsed.format ?? "format"})
            </span>
          )}
        </span>

        <span className="truncate text-xs text-muted-foreground sm:text-[13px]">
          {showPages && (
            <span className="font-mono text-foreground">
              <span className="sr-only">
                Page {file.lastPage}
                {file.totalPages ? ` of ${file.totalPages}` : ""}
              </span>
              <span aria-hidden="true">
                {file.lastPage}
                {file.totalPages ? ` / ${file.totalPages}` : ""}
              </span>
              {subtitleParts.length > 0 && " · "}
            </span>
          )}
          {subtitleParts.filter(Boolean).join(" · ")}
        </span>
      </span>

      <span className="font-mono text-xs whitespace-nowrap text-muted-foreground sm:text-[13px]">
        {file.size ? formatFileSize(file.size) : "—"}
      </span>
      <ReadStateIndicator entry={entry} />
    </>
  )

  return (
    <li className={cn("transition-colors", isLastRead && "bg-reading-surface/40")}>
      <div className="flex items-center gap-2 pr-1 sm:pr-2">
        {readable ? (
          <Link
            href={`/read/${encodeURIComponent(file.id)}`}
            prefetch={false}
            title={file.name}
            className="flex min-h-[76px] min-w-0 flex-1 items-center gap-3 px-2 py-2.5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 sm:gap-4 sm:px-3"
          >
            {rowContent}
          </Link>
        ) : (
          <div
            title={`${file.name} (only CBZ and ZIP archives can be opened in the browser reader)`}
            className="flex min-h-[76px] min-w-0 flex-1 items-center gap-3 px-2 py-2.5 opacity-65 sm:gap-4 sm:px-3"
          >
            {rowContent}
          </div>
        )}

        {hasExtraDetails && (
          <button
            type="button"
            aria-label={`${detailsOpen ? "Hide" : "Show"} details for ${title}`}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
              detailsOpen && "bg-accent text-accent-foreground"
            )}
          >
            <Info aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </button>
        )}
      </div>

      {detailsOpen && hasExtraDetails && (
        <div className="border-t bg-muted/35 px-3 py-3 text-xs text-muted-foreground sm:px-4">
          {isSuggestedEdition && (
            <p className="mb-2 text-[11px] font-medium text-muted-foreground">
              Edition details below are an automatic match and may differ from your exact release.
            </p>
          )}
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            <div>
              <dt className="inline font-medium text-foreground">File: </dt>
              <dd className="inline font-mono break-all">{file.name}</dd>
            </div>
            {edition?.publishers?.length ? (
              <div>
                <dt className="inline font-medium text-foreground">Publisher: </dt>
                <dd className="inline">{edition.publishers.join(", ")}</dd>
              </div>
            ) : null}
            {edition?.published && (
              <div>
                <dt className="inline font-medium text-foreground">Published: </dt>
                <dd className="inline">{edition.published}</dd>
              </div>
            )}
            {edition?.isbn?.length ? (
              <div>
                <dt className="inline font-medium text-foreground">ISBN: </dt>
                <dd className="inline font-mono">{edition.isbn[0]}</dd>
              </div>
            ) : null}
            {edition?.pages && edition.pages > 0 ? (
              <div>
                <dt className="inline font-medium text-foreground">Print pages: </dt>
                <dd className="inline font-mono">{edition.pages}</dd>
              </div>
            ) : null}
            {file.metadata?.edition && (
              <div>
                <dt className="inline font-medium text-foreground">Edition: </dt>
                <dd className="inline">{file.metadata.edition}</dd>
              </div>
            )}
            {file.metadata?.language && (
              <div>
                <dt className="inline font-medium text-foreground">Language: </dt>
                <dd className="inline uppercase">{file.metadata.language}</dd>
              </div>
            )}
            {editionLink && (
              <div>
                <a
                  href={editionLink.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  {editionLink.label}
                  <ExternalLink aria-hidden="true" className="size-3" />
                </a>
              </div>
            )}
          </dl>
        </div>
      )}
    </li>
  )
}

interface SeriesDetailProps {
  series: LibrarySeries
  lastReadId: string | null
  showSourceBadge: boolean
}

export function SeriesDetail({ series, lastReadId, showSourceBadge }: SeriesDetailProps) {
  const [descriptionExpanded, setDescriptionExpanded] = useState(false)
  const bannerKey = series.bannerCandidates.join("\n")
  const [bannerAttempt, setBannerAttempt] = useState<{ key: string; index: number }>({ key: bannerKey, index: 0 })
  const bannerIndex = bannerAttempt.key === bannerKey ? bannerAttempt.index : 0
  const bannerUrl = series.bannerCandidates[bannerIndex]

  const meta = series.metadata
  const anilistHref = anilistSeriesUrl(meta)
  const malHref = malSeriesUrl(meta)
  const description = cleanDescription(meta?.description)
  const statusLabel = formatSeriesStatus(series.status)
  const formatLabel = formatSeriesFormat(series.format)
  const isLocalFallback = series.sourceId === LOCAL_SOURCE_ID
  const showSource = showSourceBadge || !(isLocalFallback && series.sourceName === "Library")
  const canOpenNext = isReadableArchive(series.nextEntry.file)

  const nextIssue = entryIssueLabel(series.nextEntry.file)
  const ctaLabel =
    series.nextEntry.file.readStatus === "in_progress"
      ? `Continue${nextIssue ? ` · ${nextIssue}` : ""}`
      : series.completedCount === series.entries.length
        ? "Read again"
        : series.completedCount > 0
          ? `Next${nextIssue ? ` · ${nextIssue}` : ""}`
          : "Start reading"

  const percent =
    series.entries.length > 0 ? Math.round((series.completedCount / series.entries.length) * 100) : 0
  const countLabel = `${series.entries.length} ${series.entries.length === 1 ? "volume" : "volumes"}`
  const staff = meta?.staff ?? []
  const hasGenresOrTags = series.genres.length > 0 || series.tags.length > 0
  const hasFacts =
    !!series.creatorLine ||
    !!series.yearRange ||
    (meta?.volumes != null && meta.volumes > 0) ||
    (meta?.chapters != null && meta.chapters > 0)

  return (
    <div className="flex flex-col gap-6 sm:gap-8">
      <section className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        {bannerUrl && (
          <div className="relative h-28 w-full overflow-hidden bg-muted sm:h-40">
            {/* eslint-disable-next-line @next/next/no-img-element -- AniList series banner */}
            <img
              src={bannerUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setBannerAttempt({ key: bannerKey, index: bannerIndex + 1 })}
              className="size-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-card via-card/45 to-transparent" />
          </div>
        )}

        <div className={cn("flex flex-col gap-5 p-4 sm:flex-row sm:gap-6 sm:p-6", bannerUrl && "relative z-10 -mt-12 sm:-mt-16")}>
          <CoverImage
            candidates={series.coverCandidates}
            accentColor={series.coverColor}
            fallbackTitle={series.title}
            className="aspect-[2/3] w-28 shrink-0 rounded-xl border bg-muted shadow-sm sm:w-36"
            iconClassName="size-8"
          />

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {showSource && (
                <span className="inline-flex items-center gap-1.5 rounded-full border bg-background/85 px-2.5 py-0.5 font-medium text-foreground">
                  {isLocalFallback ? (
                    <HardDrive aria-hidden="true" className="size-3 text-muted-foreground" />
                  ) : (
                    <Server aria-hidden="true" className="size-3 text-primary" />
                  )}
                  {series.sourceName}
                </span>
              )}
              {series.hasPutio && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 font-medium text-muted-foreground">
                  <Cloud aria-hidden="true" className="size-3" />
                  {series.hasLocal ? "Local + put.io" : "put.io"}
                </span>
              )}
              {formatLabel && (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">{formatLabel}</span>
              )}
              {statusLabel && (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">{statusLabel}</span>
              )}
              {series.score !== null && (
                <span className="inline-flex items-center gap-1 rounded-full bg-reading-surface px-2.5 py-0.5 font-mono font-medium text-reading-foreground">
                  <Star aria-hidden="true" className="size-3 fill-current" />
                  {series.score}%
                </span>
              )}
              {series.adult && (
                <span className="rounded-full border border-destructive/40 px-2 py-0.5 font-mono text-[11px] font-medium text-destructive">
                  18+
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-semibold tracking-[-0.02em] break-words sm:text-[30px] sm:leading-tight">
                {series.title}
              </h1>
              {series.subtitle && (
                <p className="text-sm text-muted-foreground">{series.subtitle}</p>
              )}
            </div>

            {hasFacts && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:text-[13px]">
                {series.creatorLine && <span className="font-medium text-foreground/90">{series.creatorLine}</span>}
                {series.yearRange && <span className="font-mono">{series.yearRange}</span>}
                {meta?.volumes != null && meta.volumes > 0 && <span className="font-mono">{meta.volumes} vols total</span>}
                {meta?.chapters != null && meta.chapters > 0 && <span className="font-mono">{meta.chapters} ch</span>}
              </div>
            )}

            {hasGenresOrTags && (
              <div className="flex flex-wrap gap-1.5">
                {series.genres.map((genre) => (
                  <span
                    key={genre}
                    className="rounded-full border bg-background/60 px-2.5 py-0.5 text-xs text-muted-foreground"
                  >
                    {genre}
                  </span>
                ))}
                {series.tags.slice(0, 6).map((tag) => (
                  <span
                    key={`tag-${tag}`}
                    className="rounded-full bg-muted/70 px-2.5 py-0.5 text-xs text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-1 flex flex-wrap items-center gap-3">
              {canOpenNext && (
                <Link
                  href={`/read/${encodeURIComponent(series.nextEntry.file.id)}`}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <Play aria-hidden="true" className="size-3.5 fill-current" strokeWidth={0} />
                  {ctaLabel}
                </Link>
              )}

              <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                <span>
                  {series.completedCount} / {series.entries.length} read
                </span>
                <span>·</span>
                <span>{formatFileSize(series.totalSize)}</span>
              </div>

              {anilistHref && (
                <div className="flex items-center gap-3 text-xs sm:ml-auto">
                  <a
                    href={anilistHref}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                  >
                    AniList
                    <ExternalLink aria-hidden="true" className="size-3" />
                  </a>
                  {malHref && (
                    <a
                      href={malHref}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                    >
                      MAL
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {series.entries.length > 0 && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
              </div>
            )}
          </div>
        </div>

        {(description || staff.length > 0) && (
          <div className="flex flex-col gap-3 border-t px-4 py-4 sm:px-6">
            {description && (
              <div className="flex flex-col items-start gap-1.5">
                <p
                  className={cn(
                    "whitespace-pre-line text-sm leading-relaxed text-muted-foreground",
                    !descriptionExpanded && "line-clamp-4"
                  )}
                >
                  {description}
                </p>
                {description.length > 260 && (
                  <button
                    type="button"
                    onClick={() => setDescriptionExpanded((expanded) => !expanded)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    {descriptionExpanded ? (
                      <>
                        Show less <ChevronUp aria-hidden="true" className="size-3.5" />
                      </>
                    ) : (
                      <>
                        Read more <ChevronDown aria-hidden="true" className="size-3.5" />
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            {staff.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {staff.slice(0, 6).map((person, index) => (
                  <span key={`${person.name}-${person.role}-${index}`}>
                    <span className="text-foreground/85">{person.name}</span>
                    {person.role && <span className="opacity-80"> ({person.role})</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col">
        <div className="flex items-center justify-between gap-4 pb-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            {countLabel} · {formatFileSize(series.totalSize)}
          </h2>
        </div>

        <ul className="divide-y border-y">
          {series.entries.map((entry) => (
            <VolumeRow key={entry.file.id} entry={entry} isLastRead={entry.file.id === lastReadId} />
          ))}
        </ul>
      </section>
    </div>
  )
}
