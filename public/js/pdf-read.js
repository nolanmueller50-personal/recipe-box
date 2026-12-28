// Reads PDF files in the browser. PDFs with real text are read directly; scanned
// pages are turned into pictures and go through the photo reader.
import { readPages } from './backend.js';
import { piecesToBoxes, splitSpread, recipesFromPages } from './lib/pdf-pages.js';

const BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
const MAX_PAGES = 400;

let library = null;
async function pdfLibrary() {
  // The "legacy" build also runs on phones that are a few years old.
  library ||= import(`${BASE}legacy/build/pdf.min.mjs`).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${BASE}legacy/build/pdf.worker.min.mjs`;
    return lib;
  });
  try { return await library; } catch {
    library = null;
    throw new Error("Couldn't load a part of the app that's needed for PDFs. Check your internet connection and try again.");
  }
}

async function picture(page) {
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(4, 2400 / Math.max(size.width, size.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const canvasContext = canvas.getContext('2d');
  await page.render({ canvas, canvasContext, viewport }).promise;
  const blob = await new Promise((r) => { canvas.toBlob(r, 'image/jpeg', 0.88); });
  canvas.width = 0; // give the memory back right away; phones have little
  return blob;
}

/**
 * -> { recipes: [{ draft, text, from, to, scans }], pages, unread }
 * `scans` are pictures of the scanned pages; `unread` counts scanned pages over the limit.
 * `scanned` ({ left }) is shared between the files of one import.
 */
export async function readPdf(data, { onProgress, scanned }) {
  const lib = await pdfLibrary();
  const task = lib.getDocument({
    data: new Uint8Array(data), cMapUrl: `${BASE}cmaps/`, standardFontDataUrl: `${BASE}standard_fonts/`, wasmUrl: `${BASE}wasm/`, iccUrl: `${BASE}iccs/`,
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    throw Object.assign(new Error('unreadable'), { reason: e?.name === 'PasswordException' ? 'it is locked with a password' : "couldn't open this PDF" });
  }
  try {
    const count = Math.min(doc.numPages, MAX_PAGES);
    const pages = [];
    const pictures = [];
    const numbers = []; // the PDF page each one came from
    let unread = 0;
    for (let n = 1; n <= count; n++) {
      onProgress?.(count > 1 ? `page ${n} of ${count}` : '');
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const pieces = items.filter((i) => i.str).map((i) => {
        const [, , c, d, x, y] = lib.Util.transform(viewport.transform, i.transform);
        return { text: i.str, x, y, w: i.width, h: Math.hypot(c, d) };
      });
      let boxes = piecesToBoxes(pieces, viewport.height);
      let shot = null;
      if (boxes.reduce((sum, b) => sum + b.text.length, 0) < 40) {
        const { fnArray } = await page.getOperatorList();
        const drawn = fnArray.some((f) => f === lib.OPS.paintImageXObject || f === lib.OPS.paintInlineImageXObject || f === lib.OPS.paintImageMaskXObject);
        if (drawn && scanned.left > 0) {
          scanned.left--;
          shot = await picture(page);
          const [read] = await readPages([shot], (m) => onProgress?.(count > 1 ? `page ${n} of ${count}. ${m}` : m));
          // Without positions (the basic reader) the lines are laid out one below the other.
          boxes = read.boxes || read.text.split('\n').filter((l) => l.trim()).map((text, i) => ({ text, box: { x: 0, y: i * 30, width: text.length * 10, height: 24 } }));
        } else if (drawn) unread++;
      }
      for (const half of splitSpread(boxes, viewport.width, viewport.height)) {
        pages.push(half);
        numbers.push(n);
        pictures.push(shot);
      }
      page.cleanup();
    }
    const recipes = recipesFromPages(pages).map((r) => ({ ...r, from: numbers[r.from - 1], to: numbers[r.to - 1], scans: [...new Set(pictures.slice(r.from - 1, r.to).filter(Boolean))] }));
    return { recipes, pages: doc.numPages, unread: unread + (doc.numPages - count) };
  } finally {
    task.destroy().catch(() => {});
  }
}
