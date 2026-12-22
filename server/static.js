/**
 * Serves the files in one folder. Each file is read and compressed once and then kept in memory.
 * Every file has a version tag, so a browser that already has the current version downloads nothing.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
// Level 9 is close to the smallest there is; 10 and up take ten times longer
const BROTLI = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};
const COMPRESS = new Set(['.html', '.css', '.js', '.json', '.svg']);

/** Whether the browser takes this encoding; "br;q=0" means it does not. */
function accepts(header, encoding) {
  return String(header || '')
    .split(',')
    .map((part) => part.trim().toLowerCase().split(/\s*;\s*/))
    .some(([name, ...rest]) => name === encoding && !rest.some((r) => /^q=0(\.0*)?$/.test(r)));
}

const hasVersion = (header, etag) => String(header || '').split(',').some((t) => t.trim() === etag || t.trim() === '*');

export function createStatic(dir) {
  const kept = new Map(); // path -> { stamp, file: Promise }

  async function read(filePath) {
    const body = await fs.promises.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const file = {
      type: MIME_TYPES[ext] || 'application/octet-stream',
      // Weak, because the same version is sent in more than one encoding
      etag: `W/"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
      body
    };
    if (COMPRESS.has(ext)) [file.br, file.gzip] = await Promise.all([brotli(body, BROTLI), gzip(body)]);
    return file;
  }

  /** The file, or null. An edited file is read again, so there is no need to restart while working on the game. */
  async function load(filePath) {
    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat?.isFile()) return null;
    const stamp = `${stat.mtimeMs}-${stat.size}`;
    let entry = kept.get(filePath);
    if (entry?.stamp !== stamp) {
      entry = { stamp, file: read(filePath) };
      entry.file.catch(() => kept.get(filePath) === entry && kept.delete(filePath));
      kept.set(filePath, entry);
    }
    return entry.file;
  }

  const plain = (res, status, text) => {
    res.writeHead(status);
    res.end(text);
  };

  async function serve(req, res, pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    } catch {
      return plain(res, 400, 'Bad request');
    }
    const resolved = path.resolve(dir, `.${rel}`);
    if (rel.includes('\0') || (resolved !== dir && !resolved.startsWith(dir + path.sep))) return plain(res, 403, 'Forbidden');

    try {
      let file = await load(resolved);
      // Unknown paths that are not files open the game
      if (!file && !path.extname(resolved)) file = await load(path.join(dir, 'index.html'));
      if (!file) return plain(res, 404, 'Not found');

      // no-cache: keep a copy, but ask whether it is still current. So a new release shows up on the next visit.
      const headers = { 'Cache-Control': 'no-cache', ETag: file.etag };
      if (file.br) headers.Vary = 'Accept-Encoding';
      if (hasVersion(req.headers['if-none-match'], file.etag)) {
        res.writeHead(304, headers);
        return res.end();
      }
      const encoding = ['br', 'gzip'].find((e) => file[e] && accepts(req.headers['accept-encoding'], e));
      const body = encoding ? file[encoding] : file.body;
      if (encoding) headers['Content-Encoding'] = encoding;
      res.writeHead(200, { ...headers, 'Content-Type': file.type, 'Content-Length': body.length });
      res.end(body);
    } catch (err) {
      console.warn(`Could not serve ${rel}: ${err.message}`);
      if (!res.headersSent) plain(res, 500, 'Something went wrong');
      else res.end();
    }
  }

  /** Gets every file ready, so the first visitor doesn't wait for compression. */
  async function warmUp() {
    const names = await fs.promises.readdir(dir, { recursive: true });
    for (const name of names) await load(path.join(dir, name)).catch(() => {});
  }

  return { serve, warmUp };
}
