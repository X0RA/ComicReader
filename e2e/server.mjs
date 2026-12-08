import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import JSZip from 'jszip';
const fullscreenBundle = await build({ entryPoints: ['e2e/fullscreen-harness.tsx'], outfile: 'fullscreen.js', bundle: true, write: false, platform: 'browser' });
const bundle = await build({ entryPoints: ['e2e/harness.ts'], bundle: true, write: false, platform: 'browser' });
const readerBundle = await build({ entryPoints: ['e2e/reader-harness.tsx'], bundle: true, write: false, platform: 'browser', loader: { '.module.css': 'empty' } });
const upscaleBundle = await build({ entryPoints: ['e2e/upscale-harness.tsx'], bundle: true, write: false, platform: 'browser', loader: { '.module.css': 'empty' } });
const transferBundle = await build({ entryPoints: ['app/api/transfer/route.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { POST: transfer } = await import('data:text/javascript;base64,' + Buffer.from(transferBundle.outputFiles[0].contents).toString('base64'));
const zip = new JSZip();
zip.file('page1.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
const comic = await zip.generateAsync({ type: 'nodebuffer' });
zip.file('payload.bin', Buffer.alloc(2 * 1024 * 1024, 37));
const large = await zip.generateAsync({ type: 'nodebuffer' });
const gzipSmaller = gzipSync(large);
const incompressibleZip = new JSZip();
incompressibleZip.file('page1.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
incompressibleZip.file('noise.bin', randomBytes(8192), { compression: 'STORE' });
const incompressible = await incompressibleZip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
const gzipLarger = gzipSync(incompressible, { level: 0 });
createServer(async (req, res) => {
  if (req.url === '/fullscreen.js' || req.url === '/fullscreen.css') {
    const extension = req.url.endsWith('.css') ? '.css' : '.js';
    res.setHeader('Content-Type', extension === '.css' ? 'text/css' : 'text/javascript');
    res.end(fullscreenBundle.outputFiles.find(file => file.path.endsWith(extension)).contents); return;
  }
  if (req.url === '/fullscreen') {
    res.end('<!doctype html><link rel="stylesheet" href="/fullscreen.css"><style>body{margin:0}header{height:60px;display:flex;background:white}header button{width:60px;height:44px}output,[role=status]{position:absolute;top:100px}</style><body><script src="/fullscreen.js"></script>'); return;
  }
  if (req.url === '/api/transfer') {
    const response = await transfer(new Request('http://127.0.0.1:4319/api/transfer', { method: req.method, headers: req.headers, body: Readable.toWeb(req), duplex: 'half' }));
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
  }
  if (/^\/upscale-(models|runtime)\/[a-zA-Z0-9._-]+$/.test(req.url || '')) {
    try { const data = await readFile('public' + req.url); res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : /\.m?js$/.test(req.url) ? 'text/javascript' : 'application/octet-stream'); res.end(data); } catch { res.writeHead(404); res.end(); }
    return;
  }
  if (req.url === '/upscale.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(upscaleBundle.outputFiles[0].contents); return; }
  if (req.url === '/upscale') { res.end('<!doctype html><title>Upscaling tests</title><body><script src="/upscale.js"></script></body>'); return; }
  if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents); }
  else if (req.url === '/reader.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(readerBundle.outputFiles[0].contents); }
  else if (req.url === '/reader') res.end('<!doctype html><title>Reader tests</title><body><script src="/reader.js"></script></body>');
  else if (req.url === '/comic.cbz') { res.setHeader('Content-Length', comic.length); res.end(comic); }
  else if (req.url === '/large.cbz') { res.setHeader('Content-Length', large.length); res.end(large); }
  else if (req.url === '/stream-meta.json') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ size: large.length, incompressibleSize: incompressible.length, gzipSmallerLength: gzipSmaller.length, gzipLargerLength: gzipLarger.length })); }
  else if (req.url === '/gzip-smaller.cbz') {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', gzipSmaller.length);
    res.setHeader('Content-Type', 'application/vnd.comicbook+zip');
    res.end(gzipSmaller);
  }
  else if (req.url === '/gzip-larger.cbz') {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', gzipLarger.length);
    res.setHeader('Content-Type', 'application/vnd.comicbook+zip');
    res.end(gzipLarger);
  }
  else if (req.url === '/stream.cbz' || req.url === '/stream-chunked.cbz') {
    if (req.url === '/stream.cbz') res.setHeader('Content-Length', large.length);
    res.setHeader('Content-Type', 'application/vnd.comicbook+zip');
    res.flushHeaders();
    const parts = 4;
    const chunkSize = Math.ceil(large.length / parts);
    for (let index = 0; index < parts; index++) {
      if (res.destroyed) return;
      res.write(large.subarray(index * chunkSize, (index + 1) * chunkSize));
      if (index < parts - 1) await new Promise(resolve => setTimeout(resolve, 140));
    }
    res.end();
  }
  else if (req.url === '/stall.cbz') { res.setHeader('Content-Length', comic.length); res.write(comic.subarray(0, 32)); }
  else if (req.url === '/invalid.cbz') res.end('<html>Not a comic</html>');
  else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Storage tests</title><script src="/bundle.js"></script>'); }
}).listen(4319, '127.0.0.1');
