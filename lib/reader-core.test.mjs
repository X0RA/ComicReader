import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultReaderSettings, effectiveReaderLayout, parseReaderSettings, tapNavigation } from './reader-settings.ts';
import { archiveImageNames, croppedPageSize, detectTightMargins, detectUniformMargins, FULL_PAGE, pairReaderPages, readerCropBounds, readerPageWidth } from './reader-pages.ts';
import { decodeComicRouteId, findReaderChapter } from './reader-catalog.ts';
import { blendVerticalSeam, tileAxisSpan, upscaleTiles, writeTileIntoRow } from './upscale/tiles.ts';

const portrait = { width: 600, height: 900 };
const wide = { width: 1200, height: 800 };

test('spread pairing keeps a cover, an intervening wide page and trailing page intact', () => {
  const pages = [portrait, portrait, wide, portrait, portrait, portrait];
  assert.deepEqual(pairReaderPages(pages, true, true), [[1], [2], [3], [4, 5], [6]]);
  assert.deepEqual(pairReaderPages(pages, false, false), [[1, 2], [3, 4], [5, 6]]);
  assert.deepEqual(pairReaderPages([wide, wide, portrait], true, true), [[1], [2], [3]]);
  assert.deepEqual(pairReaderPages([], true, true), []);
});

test('every page occurs exactly once across all cover/wide policies', () => {
  const pages = Array.from({ length: 31 }, (_, index) => index % 7 === 3 ? wide : portrait);
  for (const cover of [true, false]) for (const alone of [true, false]) {
    const spreads = pairReaderPages(pages, cover, alone);
    assert.deepEqual(spreads.flat(), pages.map((_, index) => index + 1));
    assert.ok(spreads.every(spread => spread.length >= 1 && spread.length <= 2));
    if (alone) for (const spread of spreads) if (spread.some(number => pages[number - 1] === wide)) assert.equal(spread.length, 1);
  }
});

test('discovering distant wide pages preserves the visible spread and all page numbers', () => {
  const pages = [portrait, portrait, portrait, portrait, portrait, portrait, portrait, portrait];
  assert.deepEqual(pairReaderPages(pages, true, true).find(group => group.includes(4)), [4, 5]);
  pages[1] = wide;
  const groups = pairReaderPages(pages, true, true, [4, 5]);
  assert.deepEqual(groups.find(group => group.includes(4)), [4, 5]);
  assert.deepEqual(groups.flat(), [1, 2, 3, 4, 5, 6, 7, 8]);
  // A pending visible page that turns out to be wide must still stand alone.
  pages[3] = wide;
  assert.deepEqual(pairReaderPages(pages, true, true, [4, 5]).find(group => group.includes(4)), [4]);
});

test('responsive defaults and auto spread respect explicit webtoon layout', () => {
  const desktop = defaultReaderSettings(false), phone = defaultReaderSettings(true);
  assert.equal(desktop.layout, 'single');
  assert.equal(desktop.autoSpread, true);
  assert.equal(desktop.spineGap, 0);
  assert.equal(desktop.fit, 'height');
  assert.equal(desktop.crop, true);
  assert.equal(desktop.cropTightness, 100);
  assert.equal(desktop.background, 'grey');
  assert.equal(desktop.shadow, false);
  assert.deepEqual(phone, desktop);
  assert.equal(effectiveReaderLayout({ ...phone, layout: 'webtoon' }, true), 'webtoon');
  assert.equal(effectiveReaderLayout(phone, true), 'spread');
  assert.equal(effectiveReaderLayout(desktop, false), 'single');
  assert.equal(effectiveReaderLayout({ ...desktop, autoSpread: false, layout: 'spread' }, false), 'spread');
});

test('settings tolerate corruption, partial versions, wrong types and untrusted bounds', () => {
  assert.deepEqual(parseReaderSettings('{broken', true), defaultReaderSettings(true));
  assert.deepEqual(parseReaderSettings('null', false), defaultReaderSettings(false));
  assert.deepEqual(parseReaderSettings('[]', false), defaultReaderSettings(false));
  const parsed = parseReaderSettings(JSON.stringify({ layout: 'webtoon', fit: 'height', zoom: 9999, maxWidth: -5, brightness: '20', crop: 'yes', shadow: false, direction: 'sideways', unexpected: 'ignored' }), false);
  assert.equal(parsed.fit, 'width');
  assert.equal(parsed.zoom, 200);
  assert.equal(parsed.maxWidth, 400);
  assert.equal(parsed.brightness, 100);
  assert.equal(parsed.crop, true);
  assert.equal(parsed.shadow, false);
  assert.equal(parsed.direction, 'ltr');
  assert.equal('unexpected' in parsed, false);
});

test('RTL reverses side taps in paged layouts; swap and vertical taps remain independent', () => {
  const settings = { ...defaultReaderSettings(false), direction: 'rtl' };
  assert.equal(tapNavigation(settings, .1, true), 1);
  assert.equal(tapNavigation(settings, .9, true), -1);
  assert.equal(tapNavigation(settings, .5, true), 0);
  assert.equal(tapNavigation(settings, .1, false), -1);
  assert.equal(tapNavigation({ ...settings, swapTapZones: true }, .1, true), -1);
  assert.equal(tapNavigation({ ...settings, tapZones: 'vertical' }, .1, true), -1);
  assert.equal(tapNavigation({ ...settings, tapZones: 'off' }, .1, true), 0);
});

test('fit/zoom preserve aspect ratio and the no-upscale ceiling', () => {
  assert.equal(readerPageWidth(portrait, 'height', 1000, 450, 100, true), 300);
  assert.equal(readerPageWidth(portrait, 'width', 1200, 900, 200, true), 600);
  assert.equal(readerPageWidth(portrait, 'width', 1200, 900, 200, false), 2400);
  assert.equal(readerPageWidth(portrait, 'original', 300, 300, 50, true), 300);
  assert.equal(readerPageWidth(portrait, 'height', 1400, 1350, 100, true, 2), 900);
  assert.equal(readerPageWidth(portrait, 'height', 2400, 2400, 100, true, 2), 1200);
  assert.equal(readerPageWidth(portrait, 'original', 300, 300, 100, true, 2), 1200);
});

function pixels(background, border = 0, transparent = false) {
  const data = new Uint8ClampedArray(100 * 100 * 4);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    const i = (y * 100 + x) * 4;
    const edge = x < border || y < border || x >= 100 - border || y >= 100 - border;
    data[i] = data[i + 1] = data[i + 2] = edge ? background : 127;
    data[i + 3] = transparent && edge ? 0 : 255;
  }
  return data;
}

test('crop detects real uniform light/dark margins and retains safety padding', () => {
  const expected = { left: .09, top: .09, right: .91, bottom: .91 };
  assert.deepEqual(detectUniformMargins(pixels(255, 10), 100, 100), expected);
  assert.deepEqual(detectUniformMargins(pixels(0, 10), 100, 100), expected);
});

test('crop leaves blank, transparent, nonuniform and overlarge edge regions alone', () => {
  const blank = new Uint8ClampedArray(100 * 100 * 4).fill(255);
  assert.deepEqual(detectUniformMargins(blank, 100, 100), FULL_PAGE);
  assert.deepEqual(detectUniformMargins(pixels(255, 20), 100, 100), FULL_PAGE);
  assert.deepEqual(detectUniformMargins(pixels(255, 10, true), 100, 100), FULL_PAGE);
  assert.deepEqual(detectUniformMargins(pixels(127), 100, 100), FULL_PAGE);
});

test('tight crop tolerates tinted paper and isolated dust on an asymmetric right margin', () => {
  const data = pixels(255, 10);
  // A wider right margin and off-white paper with faint scan texture.
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    if (x < 10 || x >= 87 || y < 10 || y >= 90) {
      const i = (y * 100 + x) * 4, variation = (x + y) % 7;
      data.set([250 - variation, 241 - variation, 225 - variation, 255], i);
    }
  }
  data.set([0, 0, 0, 255], (40 * 100 + 98) * 4);
  data.set([0, 0, 0, 255], (41 * 100 + 98) * 4);
  const bounds = detectTightMargins(data, 100, 100);
  assert.deepEqual(bounds, { left: .0975, top: .0975, right: .8725, bottom: .9025 });
  assert.ok(1 - bounds.right > bounds.left);
});

test('tight crop preserves thin connected ink and small lettering near an edge', () => {
  const data = pixels(255, 10);
  // A 1-pixel-wide line must not be discarded as dust, nor a 3-pixel glyph.
  for (let y = 30; y < 50; y++) data.set([0, 0, 0, 255], (y * 100 + 96) * 4);
  for (const [x, y] of [[3, 70], [4, 71], [3, 72]]) data.set([0, 0, 0, 255], (y * 100 + x) * 4);
  const bounds = detectTightMargins(data, 100, 100);
  assert.ok(bounds.left < .03);
  assert.ok(bounds.right > .96);
});

test('tight crop protects blank, transparent, coloured, full-bleed and overlarge margins', () => {
  const blank = new Uint8ClampedArray(100 * 100 * 4).fill(255);
  assert.deepEqual(detectTightMargins(blank, 100, 100), FULL_PAGE);
  assert.deepEqual(detectTightMargins(pixels(255, 20), 100, 100), FULL_PAGE);
  assert.deepEqual(detectTightMargins(pixels(255, 10, true), 100, 100), FULL_PAGE);
  assert.deepEqual(detectTightMargins(pixels(127), 100, 100), FULL_PAGE);
  const coloured = pixels(255, 10);
  for (let i = 0; i < coloured.length; i += 4) if (coloured[i] === 255) coloured[i + 1] = 0;
  assert.deepEqual(detectTightMargins(coloured, 100, 100), FULL_PAGE);
  assert.deepEqual(detectTightMargins(new Uint8ClampedArray(0), 100, 100), FULL_PAGE);
});

test('tight crop handles black margins and independently estimates opposite edge colours', () => {
  assert.deepEqual(detectTightMargins(pixels(0, 10), 100, 100), { left: .0975, top: .0975, right: .9025, bottom: .9025 });
  const data = pixels(255, 10);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 10; x++) data.set([0, 0, 0, 255], (y * 100 + x) * 4);
  const bounds = detectTightMargins(data, 100, 100);
  assert.equal(bounds.left, .0975);
  assert.equal(bounds.right, .9025);
});

test('tightness is bounded, monotonic, instant geometry and disabled crop restores the original', () => {
  const page = { width: 100, height: 200, crop: { left: .01, top: .02, right: .99, bottom: .98 }, tightCrop: { left: .09, top: .08, right: .87, bottom: .92 } };
  assert.deepEqual(readerCropBounds(page, true, 0), page.crop);
  assert.deepEqual(readerCropBounds(page, true, -5), page.crop);
  assert.deepEqual(readerCropBounds(page, true, 100), page.tightCrop);
  assert.deepEqual(readerCropBounds(page, false, 100), FULL_PAGE);
  const middle = readerCropBounds(page, true, 50);
  assert.ok(middle.left > page.crop.left && middle.left < page.tightCrop.left);
  assert.ok(middle.right < page.crop.right && middle.right > page.tightCrop.right);
  const size = croppedPageSize(page, middle);
  assert.ok(Math.abs(size.width - 88) < 1e-9);
  assert.ok(Math.abs(size.height - 180) < 1e-9);
});

test('extra crop trims each axis independently at any tightness and stays bounded', () => {
  for (const tightCrop of [FULL_PAGE, { left: .1, top: .12, right: .86, bottom: .9 }]) {
    const page = { width: 600, height: 900, crop: FULL_PAGE, tightCrop };
    for (const tightness of [0, 50, 100]) {
      const base = readerCropBounds(page, true, tightness);
      const horizontal = readerCropBounds(page, true, tightness, 5, 0);
      const vertical = readerCropBounds(page, true, tightness, 0, 5);
      assert.equal(horizontal.top, base.top); assert.equal(horizontal.bottom, base.bottom);
      assert.equal(vertical.left, base.left); assert.equal(vertical.right, base.right);
      assert.ok(Math.abs((horizontal.right - horizontal.left) / (base.right - base.left) - .9) < 1e-9);
      assert.ok(Math.abs((vertical.bottom - vertical.top) / (base.bottom - base.top) - .9) < 1e-9);
      const maximum = readerCropBounds(page, true, tightness, 10, 10);
      assert.ok(Math.abs((maximum.right - maximum.left) / (base.right - base.left) - .8) < 1e-9);
      assert.ok(Math.abs((maximum.bottom - maximum.top) / (base.bottom - base.top) - .8) < 1e-9);
      assert.deepEqual(readerCropBounds(page, true, tightness, 1000, 1000), maximum);
      assert.deepEqual(readerCropBounds(page, true, tightness, -1, NaN), base);
      assert.deepEqual(readerCropBounds(page, false, tightness, 10, 10), FULL_PAGE);
    }
    assert.deepEqual(readerCropBounds(page, true, 500), tightCrop);
    assert.deepEqual(readerCropBounds(page, true, NaN), FULL_PAGE);
  }
});

test('crop settings migrate old extra trim, clamp each axis, and persist independently', () => {
  const oldDefault = parseReaderSettings('{"crop":true}', false);
  assert.equal(oldDefault.cropTightness, 100);
  assert.equal(oldDefault.cropExtraHorizontal, 0); assert.equal(oldDefault.cropExtraVertical, 0);
  for (const value of [105, 200, 450, 500, 900]) {
    const settings = parseReaderSettings(JSON.stringify({ cropTightness: value }), false);
    assert.equal(settings.cropTightness, 100);
    const extra = (Math.min(500, value) - 100) / 40;
    assert.equal(settings.cropExtraHorizontal, extra); assert.equal(settings.cropExtraVertical, extra);
    const page = { crop: FULL_PAGE, tightCrop: { left: .1, right: .9, top: .2, bottom: .8 } };
    const bounds = readerCropBounds(page, true, settings.cropTightness, settings.cropExtraHorizontal, settings.cropExtraVertical);
    assert.ok(Math.abs(bounds.left - (.1 + .8 * extra / 100)) < 1e-9);
    assert.ok(Math.abs(bounds.top - (.2 + .6 * extra / 100)) < 1e-9);
    assert.deepEqual(parseReaderSettings(JSON.stringify(settings), false), settings);
  }
  assert.equal(parseReaderSettings('{"cropTightness":-20}', false).cropTightness, 0);
  assert.equal(parseReaderSettings('{"cropTightness":"90"}', false).cropTightness, 100);
  const settings = { ...defaultReaderSettings(false), crop: true, cropTightness: 75, cropExtraHorizontal: 8.75, cropExtraVertical: 2 };
  assert.deepEqual(parseReaderSettings(JSON.stringify(settings), false), settings);
  const clamped = parseReaderSettings('{"cropTightness":450,"cropExtraHorizontal":99,"cropExtraVertical":-5}', false);
  assert.equal(clamped.cropTightness, 100); assert.equal(clamped.cropExtraHorizontal, 10); assert.equal(clamped.cropExtraVertical, 0);
  const invalid = parseReaderSettings('{"cropExtraHorizontal":"5","cropExtraVertical":null}', false);
  assert.equal(invalid.cropExtraHorizontal, 0); assert.equal(invalid.cropExtraVertical, 0);
});

test('archive filenames sort naturally and omit hidden/metadata files', () => {
  assert.deepEqual(archiveImageNames(['page10.JPG', 'page2.png', 'page1.webp', '__MACOSX/page3.jpg', 'folder/.secret/4.png', '.cover.jpg', 'ComicInfo.xml']), ['page1.webp', 'page2.png', 'page10.JPG']);
});

test('chapters are natural ordered supported archives in the same folder', () => {
  const file = (id, name, extension = 'cbz') => ({ id, name, extension, type: 'file', link: 'https://example.invalid/file.cbz' });
  const items = [{ id: 'other', type: 'folder', children: [file('outside', '001.cbz')] }, { id: 'series', type: 'folder', children: [file('10', 'Chapter 10.cbz'), file('2', 'Chapter 2.cbz'), file('1', 'Chapter 1.cbz'), file('text', 'notes.txt', 'txt')] }];
  const middle = findReaderChapter(items, '2');
  assert.equal(middle.folderId, 'series');
  assert.equal(middle.previous.id, '1');
  assert.equal(middle.next.id, '10');
  assert.equal(findReaderChapter(items, '1').previous, undefined);
  assert.equal(findReaderChapter(items, '10').next, undefined);
  assert.equal(findReaderChapter(items, 'unknown'), undefined);
});

test('chapters follow series volume order across folders in series mode and folder order in folder mode', () => {
  const series = { id: 777 };
  const file = (id, name, volume, withSeries = true) => ({
    id,
    name,
    extension: 'cbz',
    type: 'file',
    link: `https://example.invalid/${id}.cbz`,
    metadata: withSeries ? { volume, series } : undefined,
  });
  const items = [
    {
      id: 'source:srv1',
      name: 'Srv1',
      type: 'folder',
      children: [
        { id: 'srv1:local', name: 'local', type: 'folder', children: [file('srv1:v2', 'z-file.cbz', '02'), file('srv1:other', 'a-other.cbz', '01', false)] },
        { id: 'srv1:putio-root', name: 'put.io', type: 'folder', children: [{ id: 'srv1:pdir', name: 'Series', type: 'folder', children: [file('srv1:v1', 'vol01.cbz', '01'), file('srv1:v3', 'vol03.cbz', '03')] }] },
      ],
    },
    {
      id: 'source:srv2',
      name: 'Srv2',
      type: 'folder',
      children: [file('srv2:v1', 'vol01.cbz', '01')],
    },
  ];
  const inSeriesMode = findReaderChapter(items, 'srv1:v2', '0', { mode: 'series' });
  assert.equal(inSeriesMode.previous.id, 'srv1:v1');
  assert.equal(inSeriesMode.next.id, 'srv1:v3');
  assert.equal(inSeriesMode.seriesKey, 'srv1::anilist:777');

  const inFolderMode = findReaderChapter(items, 'srv1:v2', '0', { mode: 'folder' });
  assert.equal(inFolderMode.previous.id, 'srv1:other');
  assert.equal(inFolderMode.next, undefined);
  assert.equal(inFolderMode.seriesKey, 'srv1::anilist:777');

  // Non-AniList folder still uses volume metadata order in series mode, tolerates numeric volume,
  // standalone root comics do not jump to unrelated root comics, and loose downloads in a mixed
  // library resolve back to __local_folder__.
  const mixed = [
    {
      id: 'source:s1',
      name: 'S1',
      type: 'folder',
      children: [
        {
          id: 's1:unmatched',
          name: 'Unmatched',
          type: 'folder',
          children: [
            { id: 's1:z', name: 'Z.cbz', extension: 'cbz', type: 'file', link: 'https://e/z.cbz', metadata: { volume: 1 } },
            { id: 's1:a', name: 'A.cbz', extension: 'cbz', type: 'file', link: 'https://e/a.cbz', metadata: { volume: '02' } },
          ],
        },
        { id: 's1:root1', name: 'Alpha.cbz', extension: 'cbz', type: 'file', link: 'https://e/1.cbz' },
        { id: 's1:root2', name: 'Beta.cbz', extension: 'cbz', type: 'file', link: 'https://e/2.cbz' },
      ],
    },
    { id: 'loose-download', name: 'Offline.cbz', extension: 'cbz', type: 'file', link: 'https://e/o.cbz' },
  ];
  const unmatchedFirst = findReaderChapter(mixed, 's1:z', '0', { mode: 'series' });
  assert.equal(unmatchedFirst.next.id, 's1:a');
  assert.equal(unmatchedFirst.seriesKey, 's1::folder:s1:unmatched');
  assert.equal(findReaderChapter(mixed, 's1:root1', '0', { mode: 'series' }).next, undefined);
  assert.equal(findReaderChapter(mixed, 'loose-download', '0', { mode: 'folder' }).folderId, '__local_folder__');

  // Split volume ranges advance across parts and seamlessly into the next volume.
  const splitSeries = [{
    id: 'source:s1',
    name: 'S1',
    type: 'folder',
    children: [{
      id: 's1:h',
      name: 'Homunculus',
      type: 'folder',
      children: [
        { id: 's1:78-p1', name: 'Homunculus_v07-08 - Part 01.cbz', extension: 'cbz', type: 'file', link: 'https://e/3.cbz', metadata: { volume: '07-08', part: '01', series: { id: 30936 } } },
        { id: 's1:56-p2', name: 'Homunculus_v05-06 - Part 02.cbz', extension: 'cbz', type: 'file', link: 'https://e/2.cbz', metadata: { volume: '05-06', part: '02', series: { id: 30936 } } },
        { id: 's1:56-p1', name: 'Homunculus_v05-06 - Part 01.cbz', extension: 'cbz', type: 'file', link: 'https://e/1.cbz', metadata: { volume: '05-06', part: '01', series: { id: 30936 } } },
      ],
    }],
  }];
  const part2 = findReaderChapter(splitSeries, 's1:56-p2', '0', { mode: 'series' });
  assert.equal(part2.previous.id, 's1:56-p1');
  assert.equal(part2.next.id, 's1:78-p1');
});

test('reader route IDs decode percent-encoded namespaced IDs without throwing on malformed input', () => {
  const namespaced = 'db4a306e38f6826e2ec40d5c61267df4:98956968eddba4e70df7a3e74cef97ef';
  assert.equal(decodeComicRouteId(encodeURIComponent(namespaced)), namespaced);
  assert.equal(decodeComicRouteId(namespaced), namespaced);
  assert.equal(decodeComicRouteId(encodeURIComponent('source:a/b 100%')), 'source:a/b 100%');
  assert.equal(decodeComicRouteId('%E0%A4%A'), '%E0%A4%A');
});

test('feathered tile stitching blends adjacent tiles smoothly across horizontal and vertical seams', () => {
  const width = 320, height = 300, scale = 2, tileSize = 256, overlap = 16, blend = 8;
  const tiles = upscaleTiles(width, height, tileSize, overlap, 4);
  const outW = width * scale, outH = height * scale;
  const canvas = new Uint8ClampedArray(outW * outH * 4);
  const constant = (tile, r) => {
    const out = new Float32Array(tile.inputWidth * scale * tile.inputHeight * scale * 3);
    const plane = tile.inputWidth * scale * tile.inputHeight * scale;
    out.fill(r, 0, plane);
    return out;
  };
  let rowY = -1, rowTop = 0, rowHeight = 0, rowSeamHeight = 0, rowBuf;
  const flush = () => {
    if (!rowBuf) return;
    if (rowSeamHeight > 0) blendVerticalSeam(rowBuf, canvas.subarray(rowTop * outW * 4, (rowTop + rowSeamHeight) * outW * 4), outW, rowSeamHeight);
    canvas.set(rowBuf, rowTop * outW * 4);
    rowBuf = undefined;
  };
  const colors = [0.2, 0.8, 0.4, 1.0];
  tiles.forEach((tile, i) => {
    const ySpan = tileAxisSpan(tile.y, tile.height, height, tileSize, blend);
    const xSpan = tileAxisSpan(tile.x, tile.width, width, tileSize, blend);
    if (tile.y !== rowY) {
      flush(); rowY = tile.y; rowTop = ySpan.start * scale;
      rowHeight = (ySpan.end - ySpan.start) * scale;
      rowSeamHeight = tile.y > 0 ? (ySpan.prevEnd - ySpan.start) * scale : 0;
      rowBuf = new Uint8ClampedArray(outW * rowHeight * 4);
    }
    writeTileIntoRow(rowBuf, outW, rowTop, constant(tile, colors[i]), tile, scale, xSpan, ySpan);
  });
  flush();
  // Check horizontal seam at x = 256 * 2 = 512 transitions smoothly without a sudden step.
  const row = 20 * outW;
  const leftVal = canvas[(row + 511) * 4], rightVal = canvas[(row + 512) * 4];
  assert.ok(Math.abs(rightVal - leftVal) <= 6, `Expected smooth horizontal seam, got ${leftVal} -> ${rightVal}`);
  // Check vertical seam at y = 256 * 2 = 512 transitions smoothly too.
  const topVal = canvas[(511 * outW + 20) * 4], botVal = canvas[(512 * outW + 20) * 4];
  assert.ok(Math.abs(botVal - topVal) <= 6, `Expected smooth vertical seam, got ${topVal} -> ${botVal}`);
  // Check interior away from seams keeps exact tile color.
  assert.equal(canvas[(20 * outW + 20) * 4], Math.round(0.2 * 255));
  assert.equal(canvas[((outH - 5) * outW + (outW - 5)) * 4], 255);
});
