import { BookOpen } from "lucide-react";
import styles from "./reader.module.css";

interface ReaderLoadingProps {
  phase: string;
  progress: number | null;
  detail?: string;
  subdetail?: string;
}

export default function ReaderLoading({ phase, progress, detail, subdetail }: ReaderLoadingProps) {
  const determinate = progress !== null && Number.isFinite(progress);
  const value = determinate ? Math.min(100, Math.max(0, progress)) : 0;
  const rounded = Math.round(value);
  return <section aria-label="Opening comic" className="flex w-full max-w-sm flex-col items-center text-center">
    <div aria-hidden="true" className="relative mb-7 flex size-20 items-center justify-center rounded-2xl border border-primary/20 bg-primary/5 text-primary">
      <BookOpen size={32} strokeWidth={1.4} className={styles.loadingBook} />
      <span className="absolute -bottom-1 size-2 rounded-full bg-primary" />
    </div>
    <h2 className="text-lg font-medium tracking-tight">Getting your comic ready</h2>
    <p role="status" className="mt-2 text-sm text-muted-foreground">{phase}</p>
    <div role="progressbar" aria-label={phase} aria-valuemin={0} aria-valuemax={100} aria-valuenow={determinate ? rounded : undefined} className="mt-6 h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className={determinate ? "h-full rounded-full bg-primary transition-[width] duration-150 ease-out" : `${styles.loadingTrack} h-full w-1/3 rounded-full bg-primary`} style={determinate ? { width: `${value}%` } : undefined} />
    </div>
    <p className="mt-3 min-h-5 font-mono text-xs tabular-nums text-muted-foreground">
      {determinate ? (
        <>
          <span className="font-medium text-foreground">{rounded}%</span>
          {detail ? <span> · {detail}</span> : null}
        </>
      ) : (
        detail ?? "Just a moment"
      )}
    </p>
    <p className="mt-1 min-h-4 font-mono text-[11px] tabular-nums text-muted-foreground/80">
      {subdetail ?? ""}
    </p>
  </section>;
}
