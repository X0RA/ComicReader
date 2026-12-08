import { test, expect } from './storage-context';
import type {} from './reader-harness';

test.beforeEach(async ({ page }) => {
  await page.goto('/reader');
  await page.waitForFunction(() => !!window.readerTest);
});

for (const initial of [1, 50]) test(`opens around page ${initial} before the archive finishes preparing`, async ({ page }) => {
  await page.evaluate(async initial => {
    await window.readerTest.seedComic('window', 100, initial);
    window.readerTest.mountComic('window');
  }, initial);
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  const first = await page.evaluate(() => {
    const state = window.readerTest.firstReady!;
    return { initial: state.initialPage, prepared: state.prepared, preparing: state.preparing, total: state.pages.length,
      ready: state.pages.flatMap((page, index) => page.status ? [] : [index + 1]),
      cropped: state.pages.filter(page => !page.status).every(page => page.crop.left > 0 && page.tightCrop.left > 0) };
  });
  const start = Math.max(1, initial - 8), end = Math.min(100, initial + 8);
  expect(first).toEqual({ initial, prepared: end - start + 1, preparing: true, total: 100,
    ready: Array.from({ length: end - start + 1 }, (_, index) => start + index), cropped: true });
  const progress = page.getByRole('progressbar', { name: 'Preparing remaining pages' });
  await expect(progress).toBeVisible();
  await expect(progress).toHaveAttribute('aria-valuemax', '100');
  // A jump to a distant page must not wait for sequential background processing.
  await page.evaluate(() => window.readerTest.comic!.prioritize(100));
  await page.waitForFunction(() => !window.readerTest.comic!.pages[99].status);
  expect(await page.evaluate(() => window.readerTest.comic!.prepared)).toBeLessThan(50);
  await page.waitForFunction(() => !window.readerTest.comic!.preparing);
  await expect(progress).toHaveCount(0);
  expect(await page.evaluate(() => window.readerTest.comic!.pages.every(page => !page.status))).toBe(true);
});

test('unreadable pages retain their numbers as remaining pages arrive', async ({ page }) => {
  await page.evaluate(async () => {
    await window.readerTest.seedComic('damaged', 40, 20, [1, 20, 40]);
    window.readerTest.mountComic('damaged');
  });
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  expect(await page.evaluate(() => window.readerTest.firstReady!.initialPage)).toBe(20);
  await page.waitForFunction(() => !window.readerTest.comic!.preparing);
  const state = await page.evaluate(() => ({ total: window.readerTest.comic!.pages.length,
    failed: window.readerTest.comic!.pages.flatMap((page, index) => page.status === 'error' ? [index + 1] : []),
    names: window.readerTest.comic!.pages.map(page => page.name), error: window.readerTest.comic!.error }));
  expect(state.total).toBe(40);
  expect(state.failed).toEqual([1, 20, 40]);
  expect(state.names).toEqual(Array.from({ length: 40 }, (_, index) => `page${index + 1}.png`));
  expect(state.error).toBeUndefined();
});

test('a bookmarked page overrides resume progress and receives the opening window', async ({ page }) => {
  await page.evaluate(async () => {
    await window.readerTest.seedComic('bookmark', 100, 10);
    window.readerTest.mountComic('bookmark', 70);
  });
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  const result = await page.evaluate(() => {
    const state = window.readerTest.firstReady!;
    return { page: state.initialPage, ready: state.pages.flatMap((page, index) => page.status ? [] : [index + 1]) };
  });
  expect(result).toEqual({ page: 70, ready: Array.from({ length: 17 }, (_, index) => 62 + index) });
  // A second link within the same comic must not briefly reuse the old reader.
  await page.evaluate(() => window.readerTest.mountComic('bookmark', 30));
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  expect(await page.evaluate(() => window.readerTest.firstReady!.initialPage)).toBe(30);
});

test('leaving during background work revokes all page URLs and stops publications', async ({ page }) => {
  await page.evaluate(async () => {
    const active = new Set<string>();
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = blob => { const url = create(blob); active.add(url); return url; };
    URL.revokeObjectURL = url => { active.delete(url); revoke(url); };
    Object.assign(window, { activeReaderUrls: active });
    await window.readerTest.seedComic('cancel', 100, 50);
    window.readerTest.mountComic('cancel');
  });
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  const count = await page.evaluate(() => {
    window.readerTest.unmount();
    return window.readerTest.comic!.prepared;
  });
  await expect.poll(() => page.evaluate(() => (window as any).activeReaderUrls.size)).toBe(0);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.readerTest.comic!.prepared)).toBe(count);
});

test('switching chapters discards old preparation and opens the new saved position', async ({ page }) => {
  await page.evaluate(async () => {
    await window.readerTest.seedComic('old', 100, 50);
    window.readerTest.mountComic('old');
  });
  await page.waitForFunction(() => !!window.readerTest.firstReady);
  await page.evaluate(async () => {
    await window.readerTest.seedComic('new', 40, 30);
    window.readerTest.mountComic('new');
  });
  await page.waitForFunction(() => window.readerTest.firstReady?.id === 'new');
  expect(await page.evaluate(() => ({ initial: window.readerTest.firstReady!.initialPage, total: window.readerTest.firstReady!.pages.length }))).toEqual({ initial: 30, total: 40 });
  await page.waitForFunction(() => !window.readerTest.comic!.preparing);
  expect(await page.evaluate(() => window.readerTest.comic!.id)).toBe('new');
});

test('an entirely unreadable archive still reports a recoverable opening error', async ({ page }) => {
  await page.evaluate(async () => {
    await window.readerTest.seedComic('broken', 3, 1, [1, 2, 3]);
    window.readerTest.mountComic('broken');
  });
  await page.waitForFunction(() => !!window.readerTest.comic?.error);
  expect(await page.evaluate(() => window.readerTest.comic!.error)).toContain('could not be decoded');
  expect(await page.evaluate(() => window.readerTest.comic!.preparing)).toBe(false);
});

test('pending spreads show a placeholder until every crop is ready', async ({ page }) => {
  const result = await page.evaluate(() => {
    const full = { left: 0, top: 0, right: 1, bottom: 1 };
    const ready = { name: 'one', url: 'data:image/png;base64,', width: 100, height: 150, crop: full, tightCrop: full };
    const pending = { ...ready, name: 'two', url: '', status: 'pending' as const };
    window.readerTest.render([ready, pending], [1, 2], true, 'spread');
    const before = document.images.length;
    window.readerTest.render([ready, { ...ready, name: 'two' }], [1, 2], true, 'spread');
    return { before, after: document.images.length };
  });
  expect(result).toEqual({ before: 0, after: 2 });
});

test('background height changes above a scrolling reader preserve the visible position', async ({ page }) => {
  const before = await page.evaluate(async () => {
    const full = { left: 0, top: 0, right: 1, bottom: 1 };
    const pages = Array.from({ length: 10 }, (_, index) => ({ name: String(index), url: '', width: 100, height: 300, crop: full, tightCrop: full, status: 'pending' as const }));
    Object.assign(window, { scrollingPages: pages });
    window.readerTest.render(pages, [5], false, 'webtoon');
    const root = document.querySelector<HTMLElement>('[aria-label="Comic pages"]')!;
    root.style.height = '400px'; root.style.overflow = 'auto'; root.style.position = 'relative';
    root.scrollTop = document.querySelector<HTMLElement>('[data-reader-page="5"]')!.offsetTop + 40;
    root.dispatchEvent(new Event('scroll'));
    await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
    return document.querySelector('[data-reader-page="5"]')!.getBoundingClientRect().top;
  });
  const after = await page.evaluate(() => {
    const pages = (window as any).scrollingPages;
    window.readerTest.render(pages.map((page: object, index: number) => index === 0 ? { ...page, height: 600 } : page), [5], false, 'webtoon');
    return document.querySelector('[data-reader-page="5"]')!.getBoundingClientRect().top;
  });
  expect(after).toBeCloseTo(before, 1);
});

test('shows live download percentage and byte progress with Content-Length, catalog size fallback, and unknown size', async ({ page }) => {
  const meta = await page.evaluate(() => fetch('/stream-meta.json').then(res => res.json()) as Promise<{ size: number }>);

  const runStreamCase = (id: string, url: string, size?: number) => page.evaluate(async ({ id, url, size }) => {
    const snapshots: { phase: string; valuenow: string | null; text: string }[] = [];
    const record = () => {
      const section = document.querySelector('section[aria-label="Opening comic"]');
      if (!section) return;
      const bar = section.querySelector('[role="progressbar"]');
      const phase = section.querySelector('[role="status"]')?.textContent ?? '';
      const valuenow = bar?.getAttribute('aria-valuenow') ?? null;
      const text = section.textContent ?? '';
      const prev = snapshots.at(-1);
      if (!prev || prev.phase !== phase || prev.valuenow !== valuenow || prev.text !== text) {
        snapshots.push({ phase, valuenow, text });
      }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    await window.readerTest.seedRemoteComic(id, url, size);
    window.readerTest.mountComic(id);
    while (window.readerTest.firstReady?.id !== id) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    observer.disconnect();
    return snapshots;
  }, { id, url, size });

  // 1. Streaming response with Content-Length header
  const withHeader = await runStreamCase('stream-cl', '/stream.cbz');
  const headerDownloading = withHeader.filter(s => s.phase === 'Downloading for offline reading…' && s.valuenow !== null);
  const headerPercents = headerDownloading.map(s => Number(s.valuenow));
  expect(headerPercents.some(v => v > 0 && v < 100)).toBe(true);
  expect(Math.max(...headerPercents)).toBeGreaterThan(Math.min(...headerPercents));
  expect(headerDownloading.some(s => s.text.includes('%') && s.text.includes('MB'))).toBe(true);

  // 2. Chunked response without Content-Length, using catalog size fallback
  const withCatalog = await runStreamCase('stream-catalog', '/stream-chunked.cbz', meta.size);
  const catalogDownloading = withCatalog.filter(s => s.phase === 'Downloading for offline reading…' && s.valuenow !== null);
  const catalogPercents = catalogDownloading.map(s => Number(s.valuenow));
  expect(catalogPercents.some(v => v > 0 && v < 100)).toBe(true);
  expect(Math.max(...catalogPercents)).toBeGreaterThan(Math.min(...catalogPercents));
  expect(catalogDownloading.some(s => s.text.includes('%') && s.text.includes('/'))).toBe(true);

  // 3. Chunked response with neither Content-Length nor catalog size still shows live bytes downloaded
  const unknownSize = await runStreamCase('stream-unknown', '/stream-chunked.cbz', 0);
  const unknownDownloading = unknownSize.filter(s => s.phase === 'Downloading for offline reading…');
  expect(unknownDownloading.length).toBeGreaterThan(0);
  expect(unknownDownloading.every(s => s.valuenow === null)).toBe(true);
  expect(unknownDownloading.some(s => s.text.includes('downloaded'))).toBe(true);

  // 4. Underestimated catalog size switches cleanly to unknown-size mode without dropping throttling
  const underestimated = await runStreamCase('stream-under', '/stream-chunked.cbz', Math.floor(meta.size * 0.2));
  const underDownloading = underestimated.filter(s => s.phase === 'Downloading for offline reading…');
  expect(underDownloading.some(s => s.valuenow === null && s.text.includes('downloaded'))).toBe(true);
});

test('a second tab opening an in-flight download receives live intermediate progress', async ({ context, page }) => {
  const second = await context.newPage();
  await second.goto('/reader');
  await second.waitForFunction(() => !!window.readerTest);

  await page.evaluate(async () => {
    await window.readerTest.seedRemoteComic('shared-stream', '/stream.cbz');
  });

  // Start observing in Tab 2 before Tab 1 starts downloading.
  const tab2SnapshotsPromise = second.evaluate(async () => {
    const snapshots: { phase: string; valuenow: string | null; text: string }[] = [];
    const record = () => {
      const section = document.querySelector('section[aria-label="Opening comic"]');
      if (!section) return;
      const bar = section.querySelector('[role="progressbar"]');
      const phase = section.querySelector('[role="status"]')?.textContent ?? '';
      const valuenow = bar?.getAttribute('aria-valuenow') ?? null;
      const text = section.textContent ?? '';
      const prev = snapshots.at(-1);
      if (!prev || prev.phase !== phase || prev.valuenow !== valuenow || prev.text !== text) {
        snapshots.push({ phase, valuenow, text });
      }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    // Small delay so Tab 1 acquires the writer lock first.
    await new Promise(resolve => setTimeout(resolve, 60));
    window.readerTest.mountComic('shared-stream');
    while (window.readerTest.firstReady?.id !== 'shared-stream') {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    observer.disconnect();
    return snapshots;
  });

  await page.evaluate(() => window.readerTest.mountComic('shared-stream'));
  const [tab2Snapshots] = await Promise.all([
    tab2SnapshotsPromise,
    page.waitForFunction(() => window.readerTest.firstReady?.id === 'shared-stream'),
  ]);
  await second.close();

  const downloading = tab2Snapshots.filter(s => s.phase === 'Downloading for offline reading…' && s.valuenow !== null);
  const percents = downloading.map(s => Number(s.valuenow));
  expect(percents.some(v => v > 0 && v < 100)).toBe(true);
});

test('gzip-encoded archives succeed whether decoded bytes are larger or smaller than Content-Length', async ({ page }) => {
  const meta = await page.evaluate(() => fetch('/stream-meta.json').then(res => res.json()) as Promise<{
    size: number;
    incompressibleSize: number;
    gzipSmallerLength: number;
    gzipLargerLength: number;
  }>);
  expect(meta.gzipSmallerLength).toBeLessThan(meta.size);
  expect(meta.gzipLargerLength).toBeGreaterThan(meta.incompressibleSize);

  await page.evaluate(async size => {
    await window.readerTest.seedRemoteComic('gzip-smaller', '/gzip-smaller.cbz', size);
    window.readerTest.mountComic('gzip-smaller');
  }, meta.size);
  await page.waitForFunction(() => window.readerTest.firstReady?.id === 'gzip-smaller');
  expect(await page.evaluate(() => window.readerTest.comic?.error)).toBeUndefined();

  await page.evaluate(async size => {
    await window.readerTest.seedRemoteComic('gzip-larger', '/gzip-larger.cbz', size);
    window.readerTest.mountComic('gzip-larger');
  }, meta.incompressibleSize);
  await page.waitForFunction(() => window.readerTest.firstReady?.id === 'gzip-larger');
  expect(await page.evaluate(() => window.readerTest.comic?.error)).toBeUndefined();
});
