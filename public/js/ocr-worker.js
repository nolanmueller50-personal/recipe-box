// Reads the text in photos, off the main thread so the page stays responsive.
// Uses PaddleOCR's small PP-OCRv6 models. Everything runs on this device: photos
// are not sent anywhere to be read, and there is nothing to pay for.
import { PaddleOcrService } from 'https://cdn.jsdelivr.net/npm/ppu-paddle-ocr@6.12.0/web/index.js/+esm';
import { findSlope } from './lib/straighten.js';

// Pinned to one exact version of the model files.
const MODELS = 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/b703cc4d45acb2fd6efa0f1de1abc2c6d2938730/';
const FILES = {
  detection: ['detection/ort/PP-OCRv6_small_det.ort', 9982352],
  recognition: ['recognition/ort/PP-OCRv6_small_rec.ort', 21290816],
  charactersDictionary: ['recognition/ppocrv6_dict.txt', 74948],
  orientation: ['correction/PP-LCNet_x1_0_doc_ori.onnx', 6715311],
};
const TOTAL = Object.values(FILES).reduce((n, [, size]) => n + size, 0);
const MAX_SIDE = 2200;

/** Download the models once, then keep them on this device. */
async function loadModels(onProgress) {
  const cache = await caches.open('recipe-box-reader-v1').catch(() => null);
  let done = 0;
  const load = async ([path]) => {
    const url = MODELS + path;
    const hit = await cache?.match(url).catch(() => null);
    if (hit) return hit.arrayBuffer();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Couldn't download the reader (${res.status})`);
    const chunks = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      done += value.length;
      onProgress(Math.min(1, done / TOTAL));
    }
    const blob = new Blob(chunks);
    await cache?.put(url, new Response(blob)).catch(() => {}); // storage full: just download again next time
    return blob.arrayBuffer();
  };
  const entries = await Promise.all(Object.entries(FILES).map(async ([k, f]) => [k, await load(f)]));
  return Object.fromEntries(entries);
}

let ready = null;
function service(onProgress) {
  ready ??= (async () => {
    const s = new PaddleOcrService({
      model: await loadModels(onProgress),
      processing: { engine: 'canvas-native' },
      // Each line on its own with tight margins, so neighbours don't get mixed in.
      detection: { paddingVertical: 0.2 },
      recognition: { strategy: 'per-box', minimumConfidence: 0.4 },
      pageOrientation: { enabled: true },
      session: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
    });
    await s.initialize();
    return s;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

function draw(source, width, height, turn = 0) {
  const side = turn % 180 !== 0;
  const c = new OffscreenCanvas(side ? height : width, side ? width : height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((-turn * Math.PI) / 180); // turn is counter-clockwise
  ctx.drawImage(source, -width / 2, -height / 2, width, height);
  return c;
}

/** Level the lines of text by sliding thin vertical strips up or down. Nothing is cut off. */
function straighten(canvas) {
  const { width: w, height: h } = canvas;
  const k = Math.min(1, 900 / Math.max(w, h));
  const sw = Math.round(w * k);
  const sh = Math.round(h * k);
  const small = new OffscreenCanvas(sw, sh);
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const { data } = sctx.getImageData(0, 0, sw, sh);
  const gray = new Uint8Array(sw * sh);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  const slope = findSlope(gray, sw, sh);
  if (!slope.a && !slope.b) return canvas;
  const { a } = slope;
  const b = slope.b * k; // back to full-size pixels
  // Where a point ends up, measured from the middle of the page.
  const to = (x, y) => (y - x * a) / (1 + x * b);
  const ends = [to(-w / 2, -h / 2), to(w / 2, -h / 2), to(-w / 2, h / 2), to(w / 2, h / 2)];
  const top = Math.min(...ends);
  const out = new OffscreenCanvas(w, Math.ceil(Math.max(...ends) - top));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  const strip = 4;
  for (let x = 0; x < w; x += strip) {
    const n = Math.min(strip, w - x);
    const mid = x + n / 2 - w / 2;
    const y = to(mid, -h / 2);
    ctx.drawImage(canvas, x, 0, n, h, x, y - top, n, to(mid, h / 2) - y);
  }
  return out;
}

async function read(blob, onProgress) {
  const s = await service((p) => onProgress('download', p));
  onProgress('read');
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  let canvas = draw(bmp, w, h);
  bmp.close();
  const recognize = (c) => s.recognize(straighten(c), { flatten: true, noCache: true });
  // Photos taken looking straight down are often saved sideways.
  const { rotation, confidence } = await s.orient(canvas);
  let turned = null;
  if (rotation && confidence >= 0.6) turned = draw(canvas, w, h, rotation);
  if (turned && rotation !== 180) canvas = turned;
  let out = await recognize(canvas);
  if (turned && rotation === 180) {
    const other = await recognize(turned);
    if (other.confidence * other.text.length > out.confidence * out.text.length) out = other;
  }
  return { results: out.results.map(({ text, box, confidence: c }) => ({ text, box, confidence: c })), confidence: out.confidence };
}

self.onmessage = async ({ data: { id, blob } }) => {
  try {
    const result = await read(blob, (stage, progress) => self.postMessage({ id, stage, progress }));
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
self.postMessage({ hello: true });
