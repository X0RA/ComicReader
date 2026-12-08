import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProgressTracker,
  formatDownloadLoadingState,
  formatEta,
  formatTransferSize,
  formatTransferSpeed,
  resolveInFlightTotal,
} from './download-progress.ts';

test('formatTransferSize formats bytes cleanly without jittery precision', () => {
  assert.equal(formatTransferSize(0), '0 B');
  assert.equal(formatTransferSize(0.5), '<1 B');
  assert.equal(formatTransferSize(512), '512 B');
  assert.equal(formatTransferSize(500 * 1024), '500 KB');
  assert.equal(formatTransferSize(12.34 * 1024 * 1024), '12.3 MB');
  assert.equal(formatTransferSize(1.5 * 1024 ** 3), '1.50 GB');
});

test('formatTransferSpeed and formatEta format live rates and remaining time', () => {
  assert.equal(formatTransferSpeed(0), '');
  assert.equal(formatTransferSpeed(0.5), '<1 B/s');
  assert.equal(formatTransferSpeed(10 * 1024 * 1024), '10.0 MB/s');
  assert.equal(formatEta(null), '');
  assert.equal(formatEta(0), '');
  assert.equal(formatEta(14), '14s left');
  assert.equal(formatEta(90), '1m 30s left');
  assert.equal(formatEta(120), '2m left');
  assert.equal(formatEta(3660), '1h 1m left');
});

test('createProgressTracker computes percent, smoothed throughput, and ETA', () => {
  const total = 100 * 1024 * 1024;
  const tracker = createProgressTracker(total, true);
  const started = tracker.start(1000);
  assert.equal(started.percent, 0);
  assert.equal(started.totalBytes, total);
  assert.equal(started.bytesPerSecond, 0);
  assert.equal(started.etaSeconds, null);

  // Early chunk (<150ms): reports percent immediately without noisy speed/ETA
  const early = tracker.update(5 * 1024 * 1024, 1050);
  assert.equal(Math.round(early.percent), 5);
  assert.equal(early.bytesPerSecond, 0);
  assert.equal(early.etaSeconds, null);

  // Steady progress at 20 MB/s after 1s -> 80 MB remaining -> ~4s left
  const mid = tracker.update(20 * 1024 * 1024, 2000);
  assert.equal(Math.round(mid.percent), 20);
  assert.equal(Math.round(mid.bytesPerSecond / (1024 * 1024)), 20);
  assert.equal(mid.etaSeconds, 4);

  // Clamps in-flight download percent at 99% until verification/save
  const full = tracker.update(total, 5000);
  assert.equal(full.percent, 99);
  assert.equal(full.etaSeconds, null);
});

test('createProgressTracker falls back gracefully if bytes exceed a stale catalog size', () => {
  const estimate = 10 * 1024 * 1024;
  const tracker = createProgressTracker(estimate, false);
  tracker.start(0);

  const within = tracker.update(5 * 1024 * 1024, 500);
  assert.equal(Math.round(within.percent), 50);
  assert.equal(within.totalBytes, estimate);

  const exceeded = tracker.update(12 * 1024 * 1024, 1200);
  assert.equal(exceeded.percent, null);
  assert.equal(exceeded.totalBytes, 0);
  assert.equal(exceeded.receivedBytes, 12 * 1024 * 1024);
});

test('formatDownloadLoadingState maps each stage to clear UI copy and clears stale subdetail', () => {
  assert.deepEqual(
    formatDownloadLoadingState({
      stage: 'connecting',
      receivedBytes: 0,
      totalBytes: 50 * 1024 * 1024,
      percent: null,
      bytesPerSecond: 0,
      etaSeconds: null,
    }),
    {
      phase: 'Connecting to server…',
      progress: null,
      detail: '50.0 MB',
      subdetail: undefined,
    },
  );

  const downloading = formatDownloadLoadingState({
    stage: 'downloading',
    receivedBytes: 25 * 1024 * 1024,
    totalBytes: 50 * 1024 * 1024,
    percent: 50,
    bytesPerSecond: 10 * 1024 * 1024,
    etaSeconds: 3,
  });
  assert.deepEqual(downloading, {
    phase: 'Downloading for offline reading…',
    progress: 50,
    detail: '25.0 MB / 50.0 MB',
    subdetail: '10.0 MB/s · 3s left',
  });

  // Merging verifying or saving onto an existing downloading state must clear speed & ETA.
  const mergedVerifying = {
    ...downloading,
    ...formatDownloadLoadingState({
      stage: 'verifying',
      receivedBytes: 50 * 1024 * 1024,
      totalBytes: 50 * 1024 * 1024,
      percent: 100,
      bytesPerSecond: 0,
      etaSeconds: null,
    }),
  };
  assert.deepEqual(mergedVerifying, {
    phase: 'Verifying archive…',
    progress: 100,
    detail: '50.0 MB',
    subdetail: undefined,
  });

  const mergedSaving = {
    ...downloading,
    ...formatDownloadLoadingState({
      stage: 'saving',
      receivedBytes: 50 * 1024 * 1024,
      totalBytes: 50 * 1024 * 1024,
      percent: 100,
      bytesPerSecond: 0,
      etaSeconds: null,
    }),
  };
  assert.deepEqual(mergedSaving, {
    phase: 'Saving for offline reading…',
    progress: 100,
    detail: '50.0 MB',
    subdetail: undefined,
  });

  assert.deepEqual(
    formatDownloadLoadingState({
      stage: 'downloading',
      receivedBytes: 12 * 1024 * 1024,
      totalBytes: 0,
      percent: null,
      bytesPerSecond: 6 * 1024 * 1024,
      etaSeconds: null,
    }),
    {
      phase: 'Downloading for offline reading…',
      progress: null,
      detail: '12.0 MB downloaded',
      subdetail: '6.0 MB/s',
    },
  );

  assert.deepEqual(
    formatDownloadLoadingState({
      stage: 'cached',
      receivedBytes: 0,
      totalBytes: 0,
      percent: 100,
      bytesPerSecond: 0,
      etaSeconds: null,
    }),
    {
      phase: 'Opening saved comic…',
      progress: null,
      detail: undefined,
      subdetail: undefined,
    },
  );

  assert.deepEqual(resolveInFlightTotal(12_000_000, 10_000_000), { totalBytes: 0, percent: null });
});
