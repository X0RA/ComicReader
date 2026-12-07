import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import Module from 'node:module';
import {
  SOURCES_KEY,
  SOURCES_CHANGED,
  fetchCatalog,
  parseCatalog,
  parseDefaultSources,
  getDefaultSources,
  getSources,
  saveSources,
  filterActiveSources,
  mergeCatalogs,
  sourceIdForUrl,
  rememberLegacySourceId,
  resolveSourceIdForUrl,
  clearLegacySourceIds,
} from './sources.ts';

const defaultEnvSource = {
  id: sourceIdForUrl('https://default.example/contents.json'),
  name: 'Default Server',
  url: 'https://default.example/contents.json',
  isDefault: true,
};
const extra = { id: 'extra', name: 'Extra', url: 'https://extra.example/contents.json' };
const comic = { id: '1', name: 'Issue.cbz', type: 'file', link: 'comics/1.cbz', extension: 'cbz' };

function storage(t, sources = [extra], defaultSourcesRaw = JSON.stringify([{ name: defaultEnvSource.name, url: defaultEnvSource.url }])) {
  const values = new Map([[SOURCES_KEY, JSON.stringify(sources)]]);
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldEnv = process.env.NEXT_PUBLIC_DEFAULT_SOURCES;
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage); else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else delete globalThis.window;
    if (oldEnv === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_SOURCES;
    else process.env.NEXT_PUBLIC_DEFAULT_SOURCES = oldEnv;
  });
  if (defaultSourcesRaw === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_SOURCES;
  else process.env.NEXT_PUBLIC_DEFAULT_SOURCES = defaultSourcesRaw;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
}

test('parseDefaultSources parses JSON arrays, strips outer quotes, and validates custom IDs', t => {
  t.mock.method(console, 'warn', () => {});
  assert.deepEqual(parseDefaultSources(undefined), []);
  assert.deepEqual(parseDefaultSources(''), []);
  assert.deepEqual(parseDefaultSources('not-json'), []);
  assert.deepEqual(parseDefaultSources('{}'), []);

  const parsed = parseDefaultSources(JSON.stringify([
    'https://one.example/contents.json',
    { name: 'My Server', url: 'http://localhost:3000/contents.json' },
    { name: 'Duplicate URL', url: 'https://one.example/contents.json' },
    { name: 'Bad URL', url: 'ftp://invalid.example/contents.json' },
    { id: 'bad:id', name: 'Bad ID', url: 'https://bad-id.example/contents.json' },
    { id: '__local__', name: 'Reserved ID', url: 'https://reserved.example/contents.json' },
    { id: 'default', name: 'Legacy Default', url: 'https://legacy.example/contents.json' },
  ]));

  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0], {
    id: sourceIdForUrl('https://one.example/contents.json'),
    name: 'one.example',
    url: 'https://one.example/contents.json',
    isDefault: true,
  });
  assert.deepEqual(parsed[1], {
    id: sourceIdForUrl('http://localhost:3000/contents.json'),
    name: 'My Server',
    url: 'http://localhost:3000/contents.json',
    isDefault: true,
  });
  assert.equal(parsed[2].id, sourceIdForUrl('https://bad-id.example/contents.json'));
  assert.equal(parsed[3].id, sourceIdForUrl('https://reserved.example/contents.json'));
  assert.equal(parsed[4].id, 'default');

  // Stripping literal outer quotes (e.g. Docker env passing "'[...]'")
  const wrapped = parseDefaultSources(`'["https://wrapped.example/contents.json"]'`);
  assert.equal(wrapped.length, 1);
  assert.equal(wrapped[0].url, 'https://wrapped.example/contents.json');
});

test('promoting an existing user-added source to env defaults preserves its legacy ID across subsequent saves', t => {
  const promotedUrl = 'https://promoted.example/contents.json';
  storage(t, [{ id: 'old-random-id', name: 'Saved Name', url: promotedUrl }], JSON.stringify([{ name: 'Promoted', url: promotedUrl }]));
  let sources = getSources();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].id, 'old-random-id');
  assert.equal(sources[0].isDefault, true);
  assert.equal(sources[0].name, 'Promoted');

  // Adding or removing another source triggers saveSources(); the promoted legacy ID must stay intact.
  saveSources([...sources, { id: 'another', name: 'Another', url: 'https://another.example/contents.json' }]);
  sources = getSources();
  assert.equal(sources[0].id, 'old-random-id');
  assert.equal(sources.length, 2);

  saveSources([]);
  sources = getSources();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].id, 'old-random-id');
});

test('catalogs validate nested entries and accept all three wrappers', () => {
  for (const raw of [[comic], { type: 'folder', children: [comic] }, { content: [comic] }]) {
    assert.deepEqual(parseCatalog(raw), [comic]);
  }
  for (const raw of [[null], [{ id: '1', type: 'file' }], [{ ...comic, link: '' }],
    [{ id: 'folder', name: 'Folder', type: 'folder', children: [{}] }],
    [{ id: 'folder', name: 'Folder', type: 'folder' }], [comic, comic]]) {
    assert.throws(() => parseCatalog(raw));
  }
});

test('fetch resolves relative file links and cover URLs against the final redirected response URL', async t => {
  const withCovers = {
    ...structuredClone(comic),
    metadata: {
      series: { id: 1, cover: 'covers/series.jpg', banner: 'banners/top.jpg' },
      publication: { cover: { url: 'covers/v1.jpg' }, edition: { cover: 'covers/ed1.jpg' } },
    },
  };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, url: 'https://cdn.example/library/catalog.json', json: async () => [withCovers] }));
  const [fetched] = await fetchCatalog(extra);
  assert.equal(fetched.link, 'https://cdn.example/library/comics/1.cbz');
  assert.equal(fetched.metadata.series.cover, 'https://cdn.example/library/covers/series.jpg');
  assert.equal(fetched.metadata.series.banner, 'https://cdn.example/library/banners/top.jpg');
  assert.equal(fetched.metadata.publication.cover.url, 'https://cdn.example/library/covers/v1.jpg');
  assert.equal(fetched.metadata.publication.edition.cover, 'https://cdn.example/library/covers/ed1.jpg');
});

test('deadline aborts a stalled request or response body', async t => {
  for (const stallBody of [false, true]) {
    let aborted = false;
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
      const stall = () => new Promise((_, reject) => signal.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true }));
      return stallBody ? { ok: true, json: stall } : stall();
    });
    await assert.rejects(fetchCatalog(extra, 10), /too long/);
    assert.equal(aborted, true);
  }
});

test('reset notifies the mounted settings subscriber and later additions do not restore old sources', t => {
  storage(t);
  assert.deepEqual(getDefaultSources(), [defaultEnvSource]);
  let displayed = getSources();
  window.addEventListener(SOURCES_CHANGED, () => { displayed = getSources(); });
  saveSources([]);
  assert.deepEqual(displayed, [defaultEnvSource]);
  const added = { ...extra, id: 'new', url: 'https://new.example/catalog.json', isDefault: false };
  saveSources([...getSources(), added]);
  assert.deepEqual(displayed, [defaultEnvSource, added]);
  assert.deepEqual(filterActiveSources([{ id: 'source:extra' }, { id: 'source:new' }, comic]), [{ id: 'source:new' }, comic]);
});

test('mergeCatalogs wraps every source in its own source container with metadata', () => {
  const merged = mergeCatalogs([
    { source: defaultEnvSource, items: [comic] },
    { source: extra, items: [comic] },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, `source:${defaultEnvSource.id}`);
  assert.equal(merged[0].sourceId, defaultEnvSource.id);
  assert.equal(merged[0].sourceUrl, defaultEnvSource.url);
  assert.equal(merged[0].isDefaultSource, true);
  assert.equal(merged[0].children[0].id, `${defaultEnvSource.id}:1`);

  assert.equal(merged[1].id, 'source:extra');
  assert.equal(merged[1].isDefaultSource, false);
  assert.equal(merged[1].children[0].id, 'extra:1');
});

// Bundle the real DB module in memory, replacing only its storage boundary.
const built = await build({ entryPoints: ['lib/dexieDB.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['dexie'] });
const filename = `${process.cwd()}/sources-review.cjs`;
const compiled = new Module(filename);
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(built.outputFiles[0].text, filename);
const { db } = compiled.exports;
function database(t, root) {
  const cache = new Map(root === undefined ? [] : [['root', { id: 'root', content: root }]]);
  t.mock.method(db, 'transaction', async (...args) => args.at(-1)());
  t.mock.method(db.comics, 'get', async id => structuredClone(cache.get(id)));
  t.mock.method(db.comics, 'put', async row => { cache.set(row.id, structuredClone(row)); });
  t.mock.method(db, 'getReadComics', async () => []);
  t.mock.method(console, 'error', () => {});
  return cache;
}

test('malformed extra source does not discard healthy default updates', async t => {
  storage(t);
  const cache = database(t, []);
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => url === extra.url
    ? [{ id: 'bad', type: 'file' }, { id: 'bad2', type: 'file' }] : [structuredClone(comic)] }));
  const result = await db.updateFromRemoteDB();
  assert.equal(result.length, 1);
  assert.equal(result[0].id, `source:${defaultEnvSource.id}`);
  assert.equal(result[0].children[0].id, `${defaultEnvSource.id}:1`);
  assert.equal(cache.has('source:extra'), false);
});

test('empty configured sources list updates cleanly to an empty catalog', async t => {
  storage(t, [], '[]');
  const cache = database(t, []);
  const result = await db.updateFromRemoteDB();
  assert.deepEqual(result, []);
  assert.deepEqual(cache.get('root').content, []);
});

test('offline reads and failed refreshes omit removed source folders', async t => {
  storage(t, []);
  const cache = database(t, [comic, { id: 'source:extra', name: 'Extra', type: 'folder', children: [comic] }]);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  assert.deepEqual((await db.getComicsData()).map(item => item.id), ['1']);
  assert.deepEqual((await db.updateFromRemoteDB()).map(item => item.id), ['1']);
  assert.deepEqual(cache.get('root').content.map(item => item.id), ['1']);
});

test('all failed sources rebuild from their individual saved catalogs', async t => {
  storage(t);
  const cache = database(t);
  cache.set(`source:${defaultEnvSource.id}`, { id: `source:${defaultEnvSource.id}`, content: [comic] });
  cache.set('source:extra', { id: 'source:extra', content: [comic] });
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  const result = await db.updateFromRemoteDB();
  assert.deepEqual(new Set(result.map(item => item.id)), new Set([`source:${defaultEnvSource.id}`, 'source:extra']));
  assert.equal(result.find(item => item.id === 'source:extra').children[0].id, 'extra:1');
});

test('sourceIdForUrl is deterministic across equivalent URLs and legacy IDs survive remove/re-add until hard reset', t => {
  storage(t, []);
  assert.equal(sourceIdForUrl('http://localhost:3000/contents.json'), sourceIdForUrl(' http://LOCALHOST:3000/contents.json '));
  assert.match(sourceIdForUrl('http://localhost:3000/contents.json'), /^[0-9a-f]{32}$/);
  assert.notEqual(sourceIdForUrl('http://localhost:3000/contents.json'), sourceIdForUrl('http://localhost:3001/contents.json'));
  rememberLegacySourceId({ id: 'legacy-random-id', name: 'Local', url: 'http://localhost:3000/contents.json' });
  saveSources([]);
  assert.equal(resolveSourceIdForUrl('http://localhost:3000/contents.json'), 'legacy-random-id');
  clearLegacySourceIds();
  assert.equal(resolveSourceIdForUrl('http://localhost:3000/contents.json'), sourceIdForUrl('http://localhost:3000/contents.json'));
});
