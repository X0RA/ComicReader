export type DownloadStage =
  | "connecting"
  | "downloading"
  | "verifying"
  | "saving"
  | "cached";

export interface DownloadProgress {
  stage: DownloadStage;
  receivedBytes: number;
  totalBytes: number;
  percent: number | null;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export interface ReaderLoadingDisplay {
  phase: string;
  progress: number | null;
  detail: string | undefined;
  subdetail: string | undefined;
}

export function formatTransferSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1) return "<1 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))));
  const value = bytes / 1024 ** index;
  const decimals = index >= 3 ? 2 : index === 2 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[index]}`;
}

export function formatTransferSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  if (bytesPerSecond < 1) return "<1 B/s";
  return `${formatTransferSize(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "";
  const rounded = Math.max(1, Math.round(seconds));
  if (rounded < 60) return `${rounded}s left`;
  const minutes = Math.floor(rounded / 60);
  const remSeconds = rounded % 60;
  if (minutes < 60) return remSeconds > 0 ? `${minutes}m ${remSeconds}s left` : `${minutes}m left`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m left` : `${hours}h left`;
}

/**
 * Computes effective total and bounded percentage (0..99) for in-flight bytes.
 * Drops back to unknown total (0 / null) if received bytes exceed the expected total
 * (e.g. stale catalog size or hidden HTTP decompression), so UI and persisted progress
 * stay consistent and never display impossible values like "112 MB / 100 MB".
 */
export function resolveInFlightTotal(receivedBytes: number, expectedTotalBytes: number): {
  totalBytes: number;
  percent: number | null;
} {
  const received = Math.max(0, Number.isFinite(receivedBytes) ? receivedBytes : 0);
  const expected = Number.isFinite(expectedTotalBytes) && expectedTotalBytes > 0 ? expectedTotalBytes : 0;
  if (expected <= 0 || received > expected) {
    return { totalBytes: 0, percent: null };
  }
  return {
    totalBytes: expected,
    percent: Math.min(99, Math.max(0, (received / expected) * 100)),
  };
}

/**
 * Tracks smoothed transfer throughput (EWMA) and ETA for a single download stream.
 */
export function createProgressTracker(
  initialTotalBytes: number,
  _exactTotal = true,
  startTimeMs = 0,
) {
  const safeInitial = Number.isFinite(initialTotalBytes) && initialTotalBytes > 0 ? initialTotalBytes : 0;
  let startedAt = startTimeMs;
  let lastSampleAt = startTimeMs;
  let lastSampleBytes = 0;
  let smoothedBps = 0;

  return {
    start(nowMs: number): DownloadProgress {
      startedAt = nowMs;
      lastSampleAt = nowMs;
      lastSampleBytes = 0;
      smoothedBps = 0;
      return {
        stage: "downloading",
        receivedBytes: 0,
        totalBytes: safeInitial,
        percent: safeInitial > 0 ? 0 : null,
        bytesPerSecond: 0,
        etaSeconds: null,
      };
    },
    update(receivedBytes: number, nowMs: number): DownloadProgress {
      const received = Math.max(0, receivedBytes);
      const elapsedMs = nowMs - startedAt;
      const sampleElapsedMs = nowMs - lastSampleAt;

      if (sampleElapsedMs >= 150 && received > lastSampleBytes) {
        const instantBps = ((received - lastSampleBytes) * 1000) / sampleElapsedMs;
        smoothedBps = smoothedBps > 0 ? smoothedBps * 0.65 + instantBps * 0.35 : instantBps;
        lastSampleAt = nowMs;
        lastSampleBytes = received;
      } else if (smoothedBps === 0 && elapsedMs >= 150 && received > 0) {
        smoothedBps = (received * 1000) / elapsedMs;
      }

      const { totalBytes, percent } = resolveInFlightTotal(received, safeInitial);
      const bytesPerSecond = elapsedMs >= 150 ? smoothedBps : 0;
      const remaining = totalBytes > 0 ? Math.max(0, totalBytes - received) : 0;
      const etaSeconds =
        totalBytes > 0 && remaining > 0 && bytesPerSecond > 0 && elapsedMs >= 300
          ? Math.max(1, Math.ceil(remaining / bytesPerSecond))
          : null;

      return {
        stage: "downloading",
        receivedBytes: received,
        totalBytes,
        percent,
        bytesPerSecond,
        etaSeconds,
      };
    },
  };
}

export function formatDownloadLoadingState(progress: DownloadProgress): ReaderLoadingDisplay {
  switch (progress.stage) {
    case "connecting":
      return {
        phase: "Connecting to server…",
        progress: null,
        detail: progress.totalBytes > 0 ? formatTransferSize(progress.totalBytes) : "Waiting for response",
        subdetail: undefined,
      };
    case "downloading": {
      const speed = formatTransferSpeed(progress.bytesPerSecond);
      const eta = formatEta(progress.etaSeconds);
      const subdetail = [speed, eta].filter(Boolean).join(" · ") || undefined;
      if (progress.totalBytes > 0 && progress.percent !== null) {
        return {
          phase: "Downloading for offline reading…",
          progress: progress.percent,
          detail: `${formatTransferSize(progress.receivedBytes)} / ${formatTransferSize(progress.totalBytes)}`,
          subdetail,
        };
      }
      if (progress.percent !== null && progress.totalBytes <= 0) {
        return {
          phase: "Downloading for offline reading…",
          progress: progress.percent,
          detail: progress.receivedBytes > 0 ? `${formatTransferSize(progress.receivedBytes)} downloaded` : undefined,
          subdetail,
        };
      }
      return {
        phase: "Downloading for offline reading…",
        progress: null,
        detail: progress.receivedBytes > 0 ? `${formatTransferSize(progress.receivedBytes)} downloaded` : "Starting download",
        subdetail,
      };
    }
    case "verifying": {
      const size = progress.totalBytes || progress.receivedBytes;
      return {
        phase: "Verifying archive…",
        progress: 100,
        detail: size > 0 ? formatTransferSize(size) : undefined,
        subdetail: undefined,
      };
    }
    case "saving": {
      const size = progress.totalBytes || progress.receivedBytes;
      return {
        phase: "Saving for offline reading…",
        progress: 100,
        detail: size > 0 ? formatTransferSize(size) : undefined,
        subdetail: undefined,
      };
    }
    case "cached":
      return {
        phase: "Opening saved comic…",
        progress: null,
        detail: undefined,
        subdetail: undefined,
      };
  }
}
