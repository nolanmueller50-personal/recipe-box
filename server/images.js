// Store recipe photos on disk, one folder per user.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeFetch } from './import/fetch.js';

const TYPES = [
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'gif', mime: 'image/gif', test: (b) => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { ext: 'avif', mime: 'image/avif', test: (b) => b.subarray(4, 12).toString('ascii').startsWith('ftypavi') },
];

export function sniffImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  return TYPES.find((t) => t.test(buffer)) || null;
}

export function mimeForExt(ext) {
  return TYPES.find((t) => t.ext === ext)?.mime || 'application/octet-stream';
}

export class ImageStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  /** Save an image buffer for a user. Returns the public path, e.g. /images/3/abc.jpg */
  save(userId, buffer) {
    const type = sniffImage(buffer);
    if (!type) throw Object.assign(new Error('That file is not a supported image (use JPG, PNG, WebP or GIF).'), { status: 400 });
    const name = `${crypto.randomUUID()}.${type.ext}`;
    const folder = path.join(this.dir, String(userId));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), buffer);
    return `/images/${userId}/${name}`;
  }

  /** Download a remote image and save it. Returns the path, or null on failure. */
  async saveRemote(userId, url, fetchOptions = {}) {
    try {
      const res = await safeFetch(url, { maxBytes: 10 * 1024 * 1024, timeoutMs: 15000, accept: 'image/*', ...fetchOptions });
      if (res.status !== 200) return null;
      return this.save(userId, res.body);
    } catch {
      return null;
    }
  }

  /** Resolve a public path to a file on disk, only if it belongs to the user. */
  resolve(userId, publicPath) {
    const m = String(publicPath || '').match(/^\/images\/(\d+)\/([a-f0-9-]{36}\.(jpg|png|gif|webp|avif))$/);
    if (!m || Number(m[1]) !== Number(userId)) return null;
    return path.join(this.dir, m[1], m[2]);
  }

  isOwnPath(userId, publicPath) {
    return this.resolve(userId, publicPath) !== null;
  }

  remove(userId, publicPath) {
    const file = this.resolve(userId, publicPath);
    if (file) fs.rm(file, { force: true }, () => {});
  }

  removeUser(userId) {
    fs.rmSync(path.join(this.dir, String(userId)), { recursive: true, force: true });
  }

  read(userId, publicPath) {
    const file = this.resolve(userId, publicPath);
    if (!file || !fs.existsSync(file)) return null;
    return fs.readFileSync(file);
  }
}
