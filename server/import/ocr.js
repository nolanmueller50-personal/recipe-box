// Free, built-in text recognition (OCR) for printed recipes.
// Uses one shared Tesseract worker; jobs are queued so memory stays low.
import path from 'node:path';
import { createWorker } from 'tesseract.js';

let workerPromise = null;
let queue = Promise.resolve();
let cacheDir = path.resolve('data', 'ocr-cache');

export function setOcrCacheDir(dir) {
  cacheDir = dir;
}

function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker('eng', 1, { cachePath: cacheDir }).catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

/** Read the text in an image buffer. */
export function ocrImage(buffer) {
  const job = queue.then(async () => {
    const worker = await getWorker();
    const { data } = await worker.recognize(buffer);
    return { text: data.text || '', confidence: data.confidence ?? 0 };
  });
  queue = job.catch(() => {});
  return job;
}

export async function shutdownOcr() {
  if (workerPromise) {
    const w = await workerPromise.catch(() => null);
    workerPromise = null;
    await w?.terminate();
  }
}
