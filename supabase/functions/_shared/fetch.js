// Safe fetching of user-supplied URLs.
// Blocks private / internal network addresses so the server can't be used to
// poke at the machine it runs on, limits size and follows redirects manually.
import dns from 'node:dns/promises';
import net from 'node:net';
import { Buffer } from 'node:buffer';

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

export class FetchError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function isPrivateV4(ip) {
  const p = ip.split('.').map(Number);
  return (
    p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    p[0] >= 224
  );
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') ||
    v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb');
}

async function assertPublicHost(url, allowPrivate) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new FetchError('Only http and https links are supported.');
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new FetchError('That link points to a private address.');
  }
  let addresses;
  try {
    addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  } catch (e) {
    if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_NONAME' || e?.code === 'EAI_AGAIN') {
      throw new FetchError("Couldn't find that website. Check the link and try again.");
    }
    // Name lookup isn't available in some hosting environments; the fetch below will fail on its own for bad hosts.
    addresses = [];
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new FetchError('That link points to a private address.');
}

async function readLimited(res, maxBytes) {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchError('That page is too large to import.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/**
 * Fetch a URL safely. Returns { url, status, contentType, body: Buffer }.
 */
export async function safeFetch(rawUrl, { maxBytes = 8 * 1024 * 1024, timeoutMs = 20000, allowPrivate = false, accept } = {}) {
  let url;
  try {
    url = new URL(String(rawUrl).trim());
  } catch {
    throw new FetchError("That doesn't look like a web link.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop < 6; hop++) {
      await assertPublicHost(url, allowPrivate);
      let res;
      try {
        res = await fetch(url, {
          headers: accept ? { ...BROWSER_HEADERS, Accept: accept } : BROWSER_HEADERS,
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (e) {
        if (e.name === 'AbortError') throw new FetchError('The website took too long to respond.', 504);
        throw new FetchError("Couldn't reach that website.", 502);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = new URL(res.headers.get('location'), url);
        await res.body?.cancel();
        continue;
      }
      const body = await readLimited(res, maxBytes);
      return { url: url.href, status: res.status, contentType: res.headers.get('content-type') || '', body };
    }
    throw new FetchError('Too many redirects.');
  } finally {
    clearTimeout(timer);
  }
}
