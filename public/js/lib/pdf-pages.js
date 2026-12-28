// Turns the text pieces of a PDF page into the same kind of boxes the photo reader
// makes, so both go through the same cookbook layout rules. Also works out where
// one recipe stops and the next begins in a PDF with many pages.
import { recipesFromPhotos } from './photo-recipe.js';
import { layoutText } from './ocr-layout.js';
import { parseRecipeText, ING_HEAD, INS_HEAD, NOTES_HEAD, SKIP_HEAD, SERVES, TIME } from './text-parse.js';

// What browsers print around a web page: date, address, page number.
const PRINTED = /^(?:https?:\/\/\S+(?:\s+(?:page )?\d+ ?(?:\/|of) ?\d+)?|about:blank|page \d+(?: of \d+)?|\d+ ?\/ ?\d+|\d+ of \d+|\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}.*)$/i;

/** Also closes up letters that are spread out: "B E A N  S O U P". */
function tidyText(text) {
  const t = text.replace(/\u2044/g, '/').replace(/[\u2010\u2011]/g, '-').replace(/\u00a0/g, ' ').trim();
  const bits = t.split(/\s+/);
  const spread = bits.length > 4 && bits.filter((b) => /^[A-Z&'’]$/i.test(b)).length >= bits.length * 0.85;
  return (spread ? t.split(/\s{2,}/).map((w) => w.replace(/\s/g, '')).join(' ') : t).replace(/\s+/g, ' ');
}

const AMOUNT = /^[\d\u00bc-\u00be\u2150-\u215e][\d\s/.\u00bc-\u00be\u2150-\u215e]*\s*[a-z]{2,}/i;

/**
 * `pieces` are { text, x, y, w, h }: left edge, baseline (from the top), width and letter height.
 * Pieces next to each other on a line are joined; a wide gap (another column) keeps them apart.
 */
export function piecesToBoxes(pieces, pageHeight) {
  const lines = [];
  for (const p of pieces.filter((x) => x.text.trim() && x.h > 0).sort((a, b) => a.y - b.y || a.x - b.x)) {
    // The parts of a small fraction sit a little above and below the line.
    const line = lines.findLast((l) => Math.abs(l.y - p.y) < Math.max(l.h, p.h) * 0.5);
    if (line) { line.parts.push(p); if (p.h > line.h) { line.h = p.h; line.y = p.y; } } else lines.push({ y: p.y, h: p.h, parts: [p] });
  }
  const boxes = [];
  for (const l of lines) {
    let run = null;
    const runs = [];
    for (const p of l.parts.sort((a, b) => a.x - b.x)) {
      const gap = run ? p.x - run.r : 0;
      const h = run ? Math.max(run.h, p.h) : 0;
      // A large step number stays apart from its step: "1 Combine" isn't an amount.
      const stepNo = run && /^\d{1,2}\.?$/.test(run.text.trim()) && run.h > p.h * 1.3 && /^\s*["“A-Z]/.test(p.text);
      if (run && gap < h * 1.1 && !stepNo) {
        run.text += (gap > h * 0.2 && !/\s$/.test(run.text) && !/^\s/.test(p.text) ? ' ' : '') + p.text;
        run.r = Math.max(run.r, p.x + p.w);
        if (p.h > run.h) { run.h = p.h; run.y = p.y; }
      } else { run = { text: p.text, l: p.x, r: p.x + p.w, h: p.h, y: p.y }; runs.push(run); }
    }
    const edge = l.y < pageHeight * 0.07 || l.y > pageHeight * 0.93;
    if (edge && runs.some((r) => PRINTED.test(r.text.trim()))) continue;
    for (const r of runs) {
      // The photo reader leaves a margin around the text, which is taken off again later.
      const pad = Math.min(r.h * 0.52, (r.r - r.l) / 3);
      boxes.push({ text: tidyText(r.text), box: { x: r.l - pad, y: r.y - r.h * 1.05, width: r.r - r.l + 2 * pad, height: r.h * 1.3 } });
    }
  }
  return boxes;
}

/**
 * A booklet is often saved with two of its pages side by side on one wide sheet,
 * and some print a recipe in each column. The page is cut in two when nothing crosses the middle and each half has its own recipe.
 */
export function splitSpread(boxes, width, height) {
  const middle = width / 2;
  if (boxes.length < 12 || boxes.some(({ box: b }) => b.x + b.width * 0.1 < middle && b.x + b.width * 0.9 > middle)) return [boxes];
  const halves = [boxes.filter(({ box: b }) => b.x < middle), boxes.filter(({ box: b }) => b.x >= middle)];
  const usual = boxes.map((b) => b.box.height).sort((a, b) => a - b)[boxes.length >> 1];
  const heading = (t) => ING_HEAD.test(t) || INS_HEAD.test(t) || NOTES_HEAD.test(t) || SKIP_HEAD.test(t);
  const own = (half) => half.filter((b) => AMOUNT.test(b.text.replace(/^\W+/, ''))).length >= 2
    && [half.some((b) => ING_HEAD.test(b.text)), half.some((b) => b.box.height > usual * 1.3 && b.box.y < height * 0.45 && /[a-z]{3}/i.test(b.text) && !heading(b.text))];
  const [a, b] = halves.map(own);
  return a && b && ((width > height && a[0] && b[0]) || (a[1] && b[1])) ? halves : [boxes];
}

/** Chapter names, warnings and page numbers printed in the same place on page after page aren't part of a recipe. */
export function dropRepeats(pages) {
  if (pages.length < 4) return pages;
  // Two overlapping grids, so a line that moves a little is still "the same place".
  const keys = (b) => [0, 0.5].map((shift) => `${b.text.toLowerCase().replace(/\d+/g, '#')}|${shift}|${Math.floor(b.box.y / 30 + shift)}`);
  const seen = new Map();
  for (const page of pages) for (const k of new Set(page.flatMap(keys))) seen.set(k, (seen.get(k) || 0) + 1);
  const least = Math.max(3, pages.length * 0.08);
  // "Ingredients" is in the same place on every page too, but that one is needed.
  // Only at the top and bottom: "Heat the oven to 350" may well be on many pages.
  const edge = (page) => {
    const ys = page.map((b) => b.box.y);
    const top = Math.min(...ys);
    const room = (Math.max(...ys) - top) * 0.15;
    return (b) => b.box.y <= top + room || b.box.y >= top + room / 0.15 - room;
  };
  return pages.map((page) => { const atEdge = edge(page); return page.filter((b) => !atEdge(b) || keys(b).every((k) => seen.get(k) < least) || SERVES.test(b.text) || TIME.test(b.text) || ING_HEAD.test(b.text) || INS_HEAD.test(b.text) || !/[a-z]{3}|^\W*\d+\W*$/i.test(b.text) || AMOUNT.test(b.text)); });
}

const complete = (d) => d.ingredients.length >= 2 && d.instructions.length >= 1;

/**
 * Pages (each a list of boxes) -> [{ draft, text, from, to }], where from and to are page numbers.
 * A page with its own name and ingredients (or a whole recipe) starts a new recipe once the one before it is complete.
 */
export function recipesFromPages(all) {
  const pages = dropRepeats(all);
  const groups = [];
  let soFar = null; // the recipe the pages so far add up to
  pages.forEach((page, n) => {
    if (!page.length) return;
    const [own] = recipesFromPhotos([page]);
    const last = groups[groups.length - 1];
    const starts = !last || (own.ingredients.length >= 2 && ((own.title && (complete(soFar) || !soFar.ingredients.length)) || (complete(own) && complete(soFar))));
    if (starts) groups.push([n]); else last.push(n);
    soFar = recipesFromPhotos(groups[groups.length - 1].map((i) => pages[i]))[0];
  });
  return groups.flatMap((group) => {
    const boxes = group.map((i) => pages[i]);
    const text = boxes.map(layoutText).join('\n');
    let drafts = recipesFromPhotos(boxes);
    if (drafts.length === 1 && !complete(drafts[0])) {
      const plain = parseRecipeText(text);
      if (complete(plain)) drafts = [{ ...plain, title: drafts[0].title || plain.title }];
    }
    return drafts.map((draft) => ({ draft, text, from: group[0] + 1, to: group[group.length - 1] + 1 }));
  });
}
