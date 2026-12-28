// Works out how the lines of text slope in a photo, so it can be straightened
// before reading. A photo taken at an angle has lines that slope differently at
// the top and bottom, so this finds two numbers: the slope in the middle of the
// page (a) and how much it changes per pixel going down (b).
//
// When the slope is right, the ink of each line piles up in a few rows with
// clean white rows between, which gives the highest sum of squares.

/** Points where the brightness changes sharply from left to right: mostly letters. */
function inkPoints(gray, w, h, max = 16000) {
  const grad = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w - 1; x++) {
      const g = Math.abs(gray[y * w + x + 1] - gray[y * w + x - 1]);
      grad[y * w + x] = g;
      hist[g]++;
    }
  }
  let cut = 255;
  for (let n = 0; cut > 12 && n < w * h * 0.08; cut--) n += hist[cut];
  const pts = [];
  for (let y = 0; y < h; y++) for (let x = 1; x < w - 1; x++) if (grad[y * w + x] > cut) pts.push(x - w / 2, y - h / 2);
  const step = Math.max(1, Math.ceil(pts.length / 2 / max));
  if (step === 1) return Float32Array.from(pts);
  const out = [];
  for (let i = 0; i < pts.length; i += 2 * step) out.push(pts[i], pts[i + 1]);
  return Float32Array.from(out);
}

function sharpness(pts, a, b, h, bin) {
  const size = Math.ceil((h * 2) / bin);
  const rows = new Float32Array(size);
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i];
    const v = (pts[i + 1] - x * a) / (1 + x * b);
    const r = Math.floor((v + h) / bin);
    if (r >= 0 && r < size) rows[r]++;
  }
  let s = 0;
  for (let i = 0; i < size; i++) s += rows[i] * rows[i];
  return s;
}

/** gray: one byte per pixel. Returns the slope { a, b } in that image's pixels. */
export function findSlope(gray, w, h) {
  const pts = inkPoints(gray, w, h);
  if (pts.length < 400) return { a: 0, b: 0 };
  let best = { a: 0, b: 0, s: sharpness(pts, 0, 0, h, 3) };
  const tryAt = (a, b, bin) => { const s = sharpness(pts, a, b, h, bin); if (s > best.s) best = { a, b, s }; };
  for (let i = -20; i <= 20; i++) for (let j = -6; j <= 6; j++) tryAt(i * 0.01, (j * 0.02) / h, 3);
  let da = 0.005;
  let db = 0.01 / h;
  best.s = sharpness(pts, best.a, best.b, h, 2);
  for (let k = 0; k < 4; k++) {
    const { a, b } = best;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) tryAt(a + i * da, b + j * db, 2);
    da /= 2; db /= 2;
  }
  // Leave pages alone when straightening makes no real difference.
  if (best.s < sharpness(pts, 0, 0, h, 2) * 1.03) return { a: 0, b: 0 };
  return { a: best.a, b: best.b };
}
