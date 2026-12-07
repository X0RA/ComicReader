import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SOURCES_ID,
  LOCAL_SOURCE_ID,
  anilistSeriesUrl,
  buildLibraryCatalog,
  cleanDescription,
  coverCandidatesForFile,
  expandCoverUrl,
  filterLibrarySeries,
  formatLibraryUrl,
  parseLibraryRoute,
  safeEditionLink,
  sortLibrarySeries,
} from './library-catalog.ts';

const anilistGigant = {
  source: 'anilist',
  id: 100756,
  malId: 111329,
  url: 'https://evil.example/phishing',
  title: { romaji: 'GIGANT', english: 'GIGANT', native: 'GIGANT' },
  synonyms: ['ギガント'],
  description: 'A <i>wild</i> story.<br><br>Second &amp; final paragraph.',
  format: 'MANGA',
  status: 'FINISHED',
  country: 'JP',
  adult: true,
  startDate: '2017-12-08',
  endDate: '2021-09-24',
  volumes: 10,
  chapters: 93,
  genres: ['Action', 'Drama', 'Sci-Fi'],
  tags: ['Seinen'],
  score: 68,
  meanScore: 69,
  popularity: 18000,
  cover: 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/gigant.jpg',
  coverColor: '#d64545',
  banner: 'https://s4.anilist.co/file/anilistcdn/media/manga/banner/gigant.jpg',
  staff: [{ name: 'Hiroya Oku', native: '奥浩哉', role: 'Story & Art' }],
  fetchedAt: '2026-01-01T00:00:00Z',
};

function makeFile(overrides) {
  return {
    id: 'f1',
    name: 'file.cbz',
    type: 'file',
    size: 1000,
    readStatus: 'unread',
    lastPage: 0,
    totalPages: 0,
    extension: 'cbz',
    link: 'http://localhost:3000/files/file.cbz',
    ...overrides,
  };
}

test('buildLibraryCatalog groups AniList series within a source, separates sources, and detects put.io', () => {
  const data = [
    {
      id: 'source:srvA',
      name: 'Main Server',
      type: 'folder',
      sourceId: 'srvA',
      sourceUrl: 'http://localhost:3000/contents.json',
      isDefaultSource: true,
      children: [
        {
          id: 'srvA:gigant-local',
          name: 'gigant',
          type: 'folder',
          children: [
            makeFile({
              id: 'srvA:v2',
              name: 'GIGANT v02.cbz',
              displayName: 'GIGANT — Vol. 02',
              size: 2000,
              readStatus: 'in_progress',
              lastPage: 15,
              totalPages: 180,
              metadata: {
                title: 'GIGANT',
                displayName: 'GIGANT — Vol. 02',
                source: 'anilist',
                volume: '02',
                series: anilistGigant,
                tags: [],
              },
            }),
            // Unmatched extra in the same folder should merge into GIGANT rather than split into a second card.
            makeFile({
              id: 'srvA:extra',
              name: 'GIGANT Extra.cbz',
              size: 500,
              metadata: {
                title: 'GIGANT Extra',
                displayName: 'GIGANT Extra',
                source: 'filename',
                series: null,
                tags: [],
              },
            }),
          ],
        },
        {
          id: 'srvA:putio-root',
          name: 'put.io',
          type: 'folder',
          children: [
            {
              id: 'srvA:putio-gigant',
              name: 'GIGANT',
              type: 'folder',
              children: [
                makeFile({
                  id: 'srvA:v1',
                  name: 'GIGANT v01.cbz',
                  displayName: 'GIGANT — Vol. 01',
                  size: 1500,
                  readStatus: 'completed',
                  lastPage: 190,
                  totalPages: 190,
                  metadata: {
                    title: 'GIGANT',
                    displayName: 'GIGANT — Vol. 01',
                    source: 'anilist',
                    volume: '01',
                    series: anilistGigant,
                    tags: [],
                  },
                }),
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'source:srvB',
      name: 'Friend Server',
      type: 'folder',
      sourceId: 'srvB',
      sourceUrl: 'https://friend.example/contents.json',
      isDefaultSource: false,
      children: [
        {
          id: 'srvB:gigant-mirror',
          name: 'gigant',
          type: 'folder',
          children: [
            makeFile({
              id: 'srvB:v1',
              name: 'GIGANT v01.cbz',
              displayName: 'GIGANT — Vol. 01',
              size: 1800,
              metadata: {
                title: 'GIGANT',
                displayName: 'GIGANT — Vol. 01',
                source: 'anilist',
                volume: '01',
                series: anilistGigant,
                tags: [],
              },
            }),
          ],
        },
      ],
    },
  ];

  const catalog = buildLibraryCatalog(data);
  assert.equal(catalog.sources.length, 2);
  assert.equal(catalog.sources[0].name, 'Main Server');
  assert.equal(catalog.sources[0].hasPutio, true);
  assert.equal(catalog.sources[0].seriesCount, 1);
  assert.equal(catalog.sources[1].name, 'Friend Server');
  assert.equal(catalog.sources[1].seriesCount, 1);
  assert.equal(catalog.hasScores, true);

  assert.equal(catalog.series.length, 2);

  const mainSeries = catalog.series.find(s => s.sourceId === 'srvA');
  assert.equal(mainSeries.entries.length, 3);
  assert.equal(mainSeries.entries[0].file.id, 'srvA:v1');
  assert.equal(mainSeries.entries[1].file.id, 'srvA:v2');
  assert.equal(mainSeries.entries[2].file.id, 'srvA:extra');
  assert.equal(mainSeries.hasLocal, true);
  assert.equal(mainSeries.hasPutio, true);
  assert.equal(mainSeries.completedCount, 1);
  assert.equal(mainSeries.inProgressCount, 1);
  assert.equal(mainSeries.nextEntry.file.id, 'srvA:v2');
  assert.equal(mainSeries.score, 68);
  assert.equal(mainSeries.adult, true);
  assert.equal(mainSeries.creatorLine, 'Hiroya Oku');
  assert.equal(mainSeries.yearRange, '2017–2021');
  assert.equal(catalog.findSeriesForFolder('srvA:gigant-local')?.key, mainSeries.key);
  assert.equal(catalog.findSeriesForFolder('srvA:putio-gigant')?.key, mainSeries.key);

  const filtered = filterLibrarySeries(catalog.series, { sourceId: 'srvB', query: 'hiroya' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sourceName, 'Friend Server');

  const putioMatch = filterLibrarySeries(catalog.series, { sourceId: ALL_SOURCES_ID, query: 'put.io' });
  assert.equal(putioMatch.length, 1);
  assert.equal(putioMatch[0].sourceId, 'srvA');

  // Single-letter queries should not falsely match "put.io".
  const singleLetter = filterLibrarySeries(
    buildLibraryCatalog([
      {
        id: 'source:s1',
        name: 'Main',
        type: 'folder',
        sourceId: 's1',
        children: [{
          id: 's1:putio-root',
          name: 'put.io',
          type: 'folder',
          children: [makeFile({ id: 's1:z', name: 'zzzz.cbz' })],
        }],
      },
    ]).series,
    { sourceId: ALL_SOURCES_ID, query: 'p' }
  );
  assert.equal(singleLetter.length, 0);
});

test('coverCandidatesForFile prefers direct HTTPS covers first, resolves sub-path relative URLs, and rejects unsafe schemes', () => {
  const file = makeFile({
    metadata: {
      title: 'Test',
      displayName: 'Test — Vol. 01',
      source: 'anilist',
      series: anilistGigant,
      tags: [],
      publication: {
        number: '1',
        part: null,
        cover: { volume: '1', language: 'ja', url: 'https://uploads.mangadex.org/covers/abc/vol1.jpg', source: 'mangadex' },
        edition: {
          source: 'openlibrary',
          url: 'https://openlibrary.org/books/OL1M',
          title: 'Test Vol. 1',
          volume: '1',
          language: 'en',
          isbn: ['9780000000001'],
          publishers: ['Seven Seas'],
          published: '2020',
          pages: 200,
          cover: 'https://covers.openlibrary.org/b/id/123-L.jpg',
        },
        editionMatch: 'suggested',
      },
    },
  });

  const candidates = coverCandidatesForFile(file, 'http://localhost:3000/comics/contents.json');
  assert.equal(candidates[0], 'https://covers.openlibrary.org/b/id/123-L.jpg');
  assert.equal(candidates[1], 'http://localhost:3000/api/covers?url=https%3A%2F%2Fcovers.openlibrary.org%2Fb%2Fid%2F123-L.jpg');
  assert.equal(candidates[2], 'https://uploads.mangadex.org/covers/abc/vol1.jpg');
  assert.equal(candidates[4], anilistGigant.cover);

  // Sub-path relative cover resolves against full catalog URL, not just origin.
  assert.deepEqual(
    expandCoverUrl('covers/v1.jpg', 'https://cdn.example/manga/contents.json'),
    ['https://cdn.example/manga/covers/v1.jpg']
  );

  // Unsafe schemes are rejected.
  assert.deepEqual(expandCoverUrl('javascript:alert(1)', 'https://cdn.example/contents.json'), []);
  assert.deepEqual(expandCoverUrl('ftp://cdn.example/a.jpg', 'https://cdn.example/contents.json'), []);
});

test('external link helpers ignore spoofed AniList URLs and validate edition URLs', () => {
  assert.equal(anilistSeriesUrl(anilistGigant), 'https://anilist.co/manga/100756');
  assert.deepEqual(
    safeEditionLink({ url: 'https://openlibrary.org/books/OL1M' }),
    { href: 'https://openlibrary.org/books/OL1M', label: 'Open Library' }
  );
  assert.deepEqual(
    safeEditionLink({ url: 'https://books.example/item/1' }),
    { href: 'https://books.example/item/1', label: 'books.example' }
  );
  assert.equal(safeEditionLink({ url: 'javascript:alert(1)' }), null);
  assert.equal(safeEditionLink({ url: 'http://insecure.example/item' }), null);
});

test('malformed optional metadata never crashes catalog building or searching, and duplicate covers do not starve later volumes', () => {
  assert.deepEqual(expandCoverUrl(12345, 'https://third.example/contents.json'), []);
  const repeatedBroken = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/broken.jpg';
  const catalog = buildLibraryCatalog([
    {
      id: 'source:weird',
      name: 'Third Party',
      type: 'folder',
      sourceId: 'weird',
      sourceUrl: 'https://third.example/contents.json',
      children: [
        {
          id: 'weird:dir',
          name: 'broken_meta',
          type: 'folder',
          children: [
            makeFile({
              id: 'weird:1',
              name: 'Broken Meta v01.cbz',
              displayName: 999,
              metadata: {
                volume: 1,
                series: { id: 42, cover: repeatedBroken, staff: null, genres: 'bad', tags: [123, 'Slice of Life'] },
                tags: 'not-an-array',
              },
            }),
            makeFile({
              id: 'weird:2',
              name: 'Broken Meta v02.cbz',
              metadata: {
                volume: 2,
                series: { id: 42, cover: repeatedBroken, staff: [{ name: 999 }, { name: 'Real Creator', role: 'Art' }] },
                publication: { cover: { url: 404, language: 'en' } },
              },
            }),
            makeFile({
              id: 'weird:3',
              name: 'Broken Meta v03.cbz',
              metadata: {
                volume: 3,
                series: { id: 42, cover: repeatedBroken },
                publication: { cover: { url: repeatedBroken, language: 'en' } },
              },
            }),
            makeFile({
              id: 'weird:4',
              name: 'Broken Meta v04.cbz',
              metadata: {
                volume: 4,
                series: { id: 42, cover: repeatedBroken },
                publication: { cover: { url: 'https://uploads.mangadex.org/covers/x/v4.jpg', language: 'en' } },
              },
            }),
          ],
        },
      ],
    },
  ]);

  assert.equal(catalog.series.length, 1);
  const series = catalog.series[0];
  assert.equal(series.title, 'Broken Meta v01');
  assert.equal(catalog.hasScores, false);
  assert.ok(series.coverCandidates.includes('https://uploads.mangadex.org/covers/x/v4.jpg'));
  assert.equal(filterLibrarySeries(catalog.series, { sourceId: ALL_SOURCES_ID, query: 'slice' }).length, 1);
});

test('cleanDescription strips HTML tags and decodes entities', () => {
  assert.equal(
    cleanDescription(anilistGigant.description),
    'A wild story.\n\nSecond & final paragraph.'
  );
});

test('split multi-volume omnibus files sort in range + part order and group under their parent volume', () => {
  const homunculus = { ...anilistGigant, id: 30936, title: { romaji: 'Homunculus', english: 'Homunculus', native: 'ホムンクルス' } };
  const partFile = (volume, part) => makeFile({
    id: `srv:h-${volume}-p${part}`,
    name: `Homunculus_v${volume} - Part ${part}.cbz`,
    displayName: `Homunculus — Vol. ${volume} — Part ${part}`,
    size: 1000,
    metadata: {
      title: 'Homunculus',
      displayName: `Homunculus — Vol. ${volume} — Part ${part}`,
      source: 'anilist',
      volume,
      part,
      series: homunculus,
      tags: [],
      publication: { number: volume.replace(/\b0+(\d)/g, '$1'), part, cover: null, edition: null, editionMatch: 'none' },
    },
  });

  // Intentionally scrambled input order
  const catalog = buildLibraryCatalog([
    {
      id: 'source:srv',
      name: 'ComicServer',
      type: 'folder',
      sourceId: 'srv',
      sourceUrl: 'http://localhost:3000/contents.json',
      children: [{
        id: 'srv:homunculus',
        name: 'Homunculus',
        type: 'folder',
        children: [
          partFile('09-10', '02'),
          partFile('05-06', '02'),
          partFile('07-08', '01'),
          partFile('05-06', '01'),
          partFile('03-04', '04'),
          partFile('09-10', '01'),
          partFile('05', '01'),
        ],
      }],
    },
  ]);

  assert.equal(catalog.series.length, 1);
  const series = catalog.series[0];
  assert.deepEqual(
    series.entries.map((entry) => entry.file.id),
    [
      'srv:h-03-04-p04',
      'srv:h-05-p01',
      'srv:h-05-06-p01',
      'srv:h-05-06-p02',
      'srv:h-07-08-p01',
      'srv:h-09-10-p01',
      'srv:h-09-10-p02',
    ]
  );
  assert.equal(series.hasSplitVolumes, true);
  assert.equal(series.volumeCount, 5);
  const vol56 = series.volumeGroups.find((g) => g.normalizedVolume === '5-6');
  assert.equal(vol56.isSplitVolume, true);
  assert.equal(vol56.volumeLabel, 'Vol. 05-06');
  assert.equal(vol56.entries.length, 2);
  // A lone split part (Vol. 03-04 Part 04) stays a single row rather than a 1-item group.
  const vol34 = series.volumeGroups.find((g) => g.normalizedVolume === '3-4');
  assert.equal(vol34.isSplitVolume, false);
});

test('library URL routing round-trips series, source, and folder routes cleanly', () => {
  assert.equal(formatLibraryUrl({ viewMode: 'series', sourceId: ALL_SOURCES_ID, seriesKey: null, folderId: '0' }), '/');
  assert.deepEqual(parseLibraryRoute(''), {
    route: { viewMode: 'series', sourceId: ALL_SOURCES_ID, seriesKey: null, folderId: '0' },
    explicit: false,
  });

  const seriesUrl = formatLibraryUrl({ viewMode: 'series', sourceId: 'srvA', seriesKey: 'srvA::anilist:42', folderId: 'srvA:dir' });
  const parsedSeries = parseLibraryRoute(new URL(seriesUrl, 'http://localhost').search);
  assert.equal(parsedSeries.explicit, true);
  assert.equal(parsedSeries.route.viewMode, 'series');
  assert.equal(parsedSeries.route.sourceId, 'srvA');
  assert.equal(parsedSeries.route.seriesKey, 'srvA::anilist:42');

  const folderUrl = formatLibraryUrl({ viewMode: 'folders', folderId: 'srvA:dir' });
  const parsedFolder = parseLibraryRoute(new URL(folderUrl, 'http://localhost').search);
  assert.equal(parsedFolder.explicit, true);
  assert.equal(parsedFolder.route.viewMode, 'folders');
  assert.equal(parsedFolder.route.folderId, 'srvA:dir');
  assert.equal(parsedFolder.route.seriesKey, null);
});

test('bare root downloads without source folders stay accessible under a local fallback source', () => {
  const catalog = buildLibraryCatalog([
    makeFile({ id: 'saved-idb', name: 'saved-idb.cbz', size: 500 }),
    makeFile({ id: 'saved-opfs', name: 'saved-opfs.cbz', size: 1500 }),
  ]);
  assert.equal(catalog.sources.length, 1);
  assert.equal(catalog.sources[0].id, LOCAL_SOURCE_ID);
  assert.equal(catalog.sources[0].name, 'Library');
  assert.equal(catalog.series.length, 2);

  const bySizeDesc = sortLibrarySeries(catalog.series, 'size', 'desc');
  assert.equal(bySizeDesc[0].entries[0].file.id, 'saved-opfs');
});
