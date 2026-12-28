// Turns the text boxes found in a photo into lines of text in the order a
// person would read them. Recipes are often printed in columns (ingredients on
// the left, directions on the right); reading straight across mixes them up.
//
// A box is { text, box: { x, y, width, height } }.
import { parseQuantity } from './recipe-utils.js';

const ING = /^\W*(?:ingredients?|you(?:'|’)?ll need|you will need)\b.{0,20}$/i;
const INS = /^\W*(?:instructions?|directions?|method|preparation|procedure|steps)\b.{0,12}$/i;
const HEAD = (t) => ING.test(t) || INS.test(t) || /^\W*(?:notes?|tips?|nutrition(?:al)?(?: facts)?)\W*$/i.test(t);
const STEP_NUM = /^\s*\(?\d{1,2}\s*[.):]\s*(?=\D|$)/;

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const chars = (items) => median(items.map((i) => i.text.length));

/** The widest vertical strip that no box touches, with at least `min` boxes on both sides. */
function gutter(items, minGap, min = 3) {
  const xs = [...items].sort((a, b) => a.l - b.l);
  let right = xs[0].r;
  let best = null;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i].l - right;
    if (gap >= minGap && i >= min && xs.length - i >= min && (!best || gap > best.gap)) best = { gap, x: right + gap / 2 };
    right = Math.max(right, xs[i].r);
  }
  return best;
}

/** Find the tallest group of neighbouring boxes that is laid out in two columns. */
function findColumns(items, lineH) {
  let best = null;
  for (let s = 0; s + 6 <= items.length; s++) {
    if (best && items.length - s <= best.count) break;
    for (let e = items.length; e - s >= 6 && (!best || e - s > best.count); e--) {
      const run = items.slice(s, e);
      const g = gutter(run, lineH * 0.7);
      if (!g) continue;
      const left = run.filter((i) => i.cx < g.x);
      const right = run.filter((i) => i.cx >= g.x);
      // Amounts, bullets or step numbers standing apart from their text are not a column.
      if (chars(left) < 7 || chars(right) < 7) continue;
      const top = Math.max(left[0].cy, right[0].cy);
      const bottom = Math.min(left[left.length - 1].cy, right[right.length - 1].cy);
      if (bottom - top < lineH * 1.5) continue; // one above the other, not side by side
      best = { count: e - s, s, e, left, right };
      break;
    }
  }
  if (!best) return null;
  // A heading such as "Method" below both columns starts the next section.
  const rest = [];
  const trim = (col, other) => {
    const floor = other[other.length - 1].cy + lineH * 0.5;
    const at = col.findIndex((i) => i.cy > floor && HEAD(i.text));
    if (at > 0) rest.push(...col.splice(at));
  };
  trim(best.left, best.right);
  trim(best.right, best.left);
  return { ...best, rest };
}

/** One column: join boxes that sit on the same row, then rejoin wrapped lines. */
function columnLines(items, lineH) {
  const rows = [];
  for (const it of items) {
    const row = rows.find((r) => Math.abs(r.cy - it.cy) < Math.min(r.h, it.h) * 0.45 && r.items.every((o) => it.l > o.r - lineH * 0.6 || it.r < o.l + lineH * 0.6));
    if (row) row.items.push(it); else rows.push({ cy: it.cy, h: it.h, items: [it] });
  }
  const lines = rows.map((r) => {
    r.items.sort((a, b) => a.l - b.l);
    return { text: r.items.map((i) => i.text).join(' '), cy: r.cy, l: r.items[0].l, r: Math.max(...r.items.map((i) => i.r)) };
  });
  const gaps = lines.slice(1).map((l, i) => l.cy - lines[i].cy);
  const right = Math.max(...lines.map((l) => l.r));
  const width = right - Math.min(...lines.map((l) => l.l));
  const out = [];
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    // Same paragraph: the line above runs to the edge and this one follows closely.
    const wrapped = prev
      && prev.text.length >= 30 && prev.r > right - width * 0.2
      && gaps[i - 1] < Math.min(...gaps) * 1.35
      && !STEP_NUM.test(l.text) && !parseQuantity(l.text) && !HEAD(l.text) && !/:$/.test(prev.text)
      && !HEAD(prev.text) && !parseQuantity(prev.text.replace(STEP_NUM, ''));
    if (wrapped) out[out.length - 1] += ` ${l.text}`; else out.push(l.text);
  });
  return out;
}

function read(items, lineH, depth = 0) {
  if (!items.length) return [];
  const c = depth < 6 ? findColumns(items, lineH) : null;
  if (!c) return columnLines(items, lineH);
  const cols = [c.left, c.right];
  // The recipe parser expects ingredients first.
  if (c.right.some((i) => ING.test(i.text)) && c.left.some((i) => INS.test(i.text)) && !c.left.some((i) => ING.test(i.text))) cols.reverse();
  const after = [...c.rest, ...items.slice(c.e)].sort((a, b) => a.cy - b.cy);
  return [items.slice(0, c.s), ...cols, after].flatMap((part) => read(part, lineH, depth + 1));
}

// Words that often get stuck together ("sheetsand bake"). A word is only split
// when it isn't on the list itself and every piece is.
const WORDS = new Set(`a an and the in into of on onto to for from with without until about at or by over then is are it as if not all both each
add bake baking baked beat beaten blend boil boiling bring brown butter chill chopped combine cook cooked cookie cookies cool cover cream crushed cup cups cut dice diced
drain drop egg eggs fill flour fluffy fold fresh frozen garlic golden grated grease greased ground hand heat hot large light low medium melt melted milk minced minutes minute hour hours
mix mixture oats oil onion oven packed pan pepper place pour powder preheat remove rounded salt serve set sheet sheets sift simmer sliced small smooth soda softened spoonfuls spread sprinkle stir sugar sugars
teaspoon teaspoons tablespoon tablespoons top unsalted vanilla vinegar warm water well whisk white cloves cinnamon cheese chicken beef cold dry wet bowl skillet pot edges
buttermilk cornstarch meatballs saltwater eggnog stovetop overcook overcooked overnight panfry potpie hotpot ovenproof undercook topping toppings`.split(/\s+/));
const SHORT_OK = new Set(['a', 'an', 'in', 'of', 'on', 'to', 'at', 'or', 'by', 'is', 'it', 'as', 'if']);

function splitStuck(word) {
  const w = word.toLowerCase();
  if (w.length < 5 || WORDS.has(w)) return word;
  const cut = (from) => {
    if (from === w.length) return [];
    for (let to = w.length; to > from + 1; to--) {
      const piece = w.slice(from, to);
      if (!WORDS.has(piece) || (from === 0 && to === w.length)) continue;
      const rest = cut(to);
      if (rest) return [word.slice(from, to), ...rest];
    }
    return null;
  };
  const parts = cut(0);
  // Two tiny pieces are more likely to be a real word than a mistake.
  return parts && parts.some((p) => !SHORT_OK.has(p.toLowerCase())) ? parts.join(' ') : word;
}

/** Fix small reading mistakes, such as letters mistaken for digits: "35o degrees" -> "350 degrees". */
export function tidy(text) {
  return text
    .replace(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]+/g, ' ').trim() // stray non-English characters
    .replace(/\b(\d+)[oO]+(?=\b|°)/g, (m, d) => d + '0'.repeat(m.length - d.length))
    .replace(/^[lI|](?=\s*(?:\/\s*\d|\d\/\d|cups?\b|tsp|tbsp|tea|table|lb|oz|can\b|pound|stick|pkg|package))/, '1')
    .replace(/(\d)\s*\/\s*(\d)/g, '$1/$2')
    // Spaces lost after punctuation: "butter,softened", "1 tsp.salt", "F.Grease"
    .replace(/([,;])(?=[a-z])/gi, '$1 ')
    .replace(/\b(tsp|tbsp|oz|lbs?|pkg|c)\.(?=[a-z])/gi, '$1. ')
    .replace(/\.(?=[A-Z][a-z])/g, '. ')
    .replace(/([a-z]{3})(?=[A-Z][a-z]{2})/g, '$1 ') // "OatmealCookies"
    .replace(/(\d)(?=(?:cups?|tsps?|tbsps?|teaspoons?|tablespoons?|ounces?|pounds?|eggs?|cans?|minutes?|hours?|degrees?)\b)/gi, '$1 ')
    .replace(/[A-Za-z]{5,}/g, splitStuck)
    .replace(/ {2,}/g, ' ');
}

export function layoutText(results) {
  const items = (results || [])
    .filter((r) => /[a-z0-9]/i.test(r.text || '')) // skip specks and patterns read as symbols
    .map(({ text, box: b }) => ({ text: tidy(text.trim()), l: b.x, r: b.x + b.width, cx: b.x + b.width / 2, cy: b.y + b.height / 2, h: b.height }))
    .sort((a, b) => a.cy - b.cy || a.l - b.l);
  if (!items.length) return '';
  return read(items, median(items.map((i) => i.h))).join('\n');
}
