"use client"

import { useState } from "react"
import { BookOpen } from "lucide-react"
import { cn } from "@/lib/utils"

interface CoverImageProps {
  candidates: string[]
  alt?: string
  accentColor?: string | null
  className?: string
  imgClassName?: string
  iconClassName?: string
  fallbackTitle?: string
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export function CoverImage({
  candidates,
  alt = "",
  accentColor,
  className,
  imgClassName,
  iconClassName,
  fallbackTitle,
}: CoverImageProps) {
  const key = candidates.join("\n")
  const [attempt, setAttempt] = useState<{ key: string; index: number }>({ key, index: 0 })
  const index = attempt.key === key ? attempt.index : 0
  const src = candidates[index]

  const tintStyle =
    !src && accentColor && HEX_COLOR.test(accentColor.trim())
      ? { backgroundColor: `color-mix(in srgb, ${accentColor.trim()} 16%, var(--muted))` }
      : undefined

  return (
    <div
      style={tintStyle}
      className={cn(
        "relative flex items-center justify-center overflow-hidden bg-muted text-muted-foreground select-none",
        className
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- external/proxied catalog covers and local cached thumbnails
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setAttempt({ key, index: index + 1 })}
          className={cn("size-full object-cover", imgClassName)}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 px-3 text-center">
          <BookOpen aria-hidden="true" className={cn("size-6 opacity-60", iconClassName)} strokeWidth={1.6} />
          {fallbackTitle && (
            <span className="line-clamp-3 text-[11px] leading-snug font-medium text-muted-foreground/85">
              {fallbackTitle}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
