// Turns the text boxes found in a photo into lines of text in the order a
// person would read them. Recipes are often printed in columns (ingredients on
// the left, directions on the right); reading straight across mixes them up.
//
// A box is { text, box: { x, y, width, height } }.

import { normalizeFractions } from './recipe-utils.js';

const ING = /^\W*(?:ingredients?|you(?:'|’)?ll need|you will need)\b.{0,20}$/i;
const INS = /^\W*(?:instructions?|directions?|method|preparation|procedure|steps)\b.{0,12}$/i;
const HEAD = (t) => ING.test(t) || INS.test(t) || /^\W*(?:notes?|tips?|nutrition(?:al)?(?: facts)?)\W*$/i.test(t);

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const chars = (items) => median(items.map((i) => i.text.length));

/** Vertical strips that no box touches, with at least `min` boxes on both sides, widest first. */
function gutters(items, minGap, min = 3) {
  const xs = [...items].sort((a, b) => a.l - b.l);
  let right = xs[0].r;
  const found = [];
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i].l - right;
    if (gap >= minGap && i >= min && xs.length - i >= min) found.push({ gap, x: right + gap / 2 });
    right = Math.max(right, xs[i].r);
  }
  return found.sort((a, b) => b.gap - a.gap);
}

/** Find the tallest group of neighbouring boxes that is laid out in two columns. */
function findColumns(items, lineH) {
  let best = null;
  for (let s = 0; s + 6 <= items.length; s++) {
    if (best && items.length - s <= best.count) break;
    for (let e = items.length; e - s >= 6 && (!best || e - s > best.count); e--) {
      const run = items.slice(s, e);
      const cut = gutters(run, lineH * 0.9).map((g) => ({ left: run.filter((i) => i.cx < g.x), right: run.filter((i) => i.cx >= g.x) })).find(({ left, right }) => {
        // Amounts, bullets or step numbers standing apart from their text are not a column.
        if (chars(left) < 7 || chars(right) < 7) return false;
        const top = Math.max(left[0].cy, right[0].cy);
        const bottom = Math.min(left[left.length - 1].cy, right[right.length - 1].cy);
        return bottom - top >= lineH * 1.5; // side by side, not one above the other
      });
      if (!cut) continue;
      best = { count: e - s, s, e, ...cut };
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

/** Join boxes that sit on the same row into lines. */
export function rowsOf(items, lineH) {
  const rows = [];
  for (const it of items) {
    const row = rows.find((r) => Math.abs(r.cy - it.cy) < Math.min(r.h, it.h) * 0.45 && r.items.every((o) => it.l > o.r - lineH * 0.6 || it.r < o.l + lineH * 0.6));
    if (row) row.items.push(it); else rows.push({ cy: it.cy, h: it.h, items: [it] });
  }
  return rows.flatMap((r) => {
    r.items.sort((x, y) => x.l - y.l);
    // Two ingredients printed side by side stay separate.
    const groups = [[r.items[0]]];
    for (const i of r.items.slice(1)) {
      const g = groups[groups.length - 1];
      if (i.l - g[g.length - 1].r > lineH * 0.8 && /^\d\S* +[a-z]/i.test(i.text) && /^\d\S* +[a-z]/i.test(g[0].text)) groups.push([i]); else g.push(i);
    }
    return groups.map((items) => ({ ...r, items }));
  }).map((r) => {
    return { text: tidy(r.items.map((i) => i.text).join(' ')), cy: r.cy, h: r.h, l: r.items[0].l, r: Math.max(...r.items.map((i) => i.r)) };
  });
}

/** Split a page into columns and full-width parts, in reading order. */
export function regionsOf(items, lineH, depth = 0) {
  if (!items.length) return [];
  const c = depth < 6 ? findColumns(items, lineH) : null;
  if (!c) return [items];
  const cols = [c.left, c.right];
  // Ingredients come first, wherever they are printed.
  if (c.right.some((i) => ING.test(i.text)) && c.left.some((i) => INS.test(i.text)) && !c.left.some((i) => ING.test(i.text))) cols.reverse();
  const after = [...c.rest, ...items.slice(c.e)].sort((x, y) => x.cy - y.cy);
  return [items.slice(0, c.s), ...cols, after].flatMap((part) => regionsOf(part, lineH, depth + 1));
}

// Words that often get stuck together ("sheetsand bake"). A word is only split
// when it isn't on the list itself and every piece is.
const WORDS = new Set(`a an and the in into of on onto to for from with without until about at or by over then is are it as if not all both each
add bake baking baked beat beaten blend boil boiling bring brown butter chill chopped combine cook cooked cookie cookies cool cover cream crushed cup cups cut dice diced
drain drop egg eggs fill flour fluffy fold fresh frozen garlic golden grated grease greased ground hand heat hot large light low medium melt melted milk minced minutes minute hour hours
mixing mix mixture oats oil onion oven packed pan pepper place pour powder preheat remove rounded salt serve set sheet sheets sift simmer sliced small smooth soda softened spoonfuls spread sprinkle stir sugar sugars
teaspoon teaspoons tablespoon tablespoons top unsalted vanilla vinegar warm water well whisk white cloves cinnamon cheese chicken beef cold dry wet bowl skillet pot edges
lemon lemons tomato tomatoes medium parmesan simmering
cake cakes pie pies soup salad bread rice casserole pudding sauce potato potatoes bean beans corn dish pork ham fish shrimp apple apples banana chocolate more came
buttermilk cornstarch meatballs saltwater eggnog stovetop overcook overcooked overnight panfry potpie hotpot ovenproof undercook topping toppings
saucepan saucepans stockpot stewpot pancake pancakes cupcake cupcakes cheesecake cheesecakes shortcake hotcakes fishcakes cornbread shortbread flatbread sweetbread applesauce buttercream saltines
stirfry icebox lemongrass browned buttered salted peppered creamed coldcuts beanpot ovens hotdish potlid setup`.split(/\s+/));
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

const UNIT1 = '(?:cup|c\\.|tsp|tbsp|teaspoon|tablespoon|pint|pt\\.|quart|yeast)';
const PART = { 12: '1/2', 13: '1/3', 14: '1/4', 18: '1/8', 23: '2/3', 34: '3/4', 38: '3/8', 58: '5/8', 78: '7/8' };
/**
 * Small stacked fractions lose their bar: "13 cup" is really 1/3 cup. "Cup"
 * (not "cups") means one or less, which is what gives it away.
 */
function fixFractions(text) {
  return text
    .replace(/[½⅟]\s?\/?\s?([2348])(?!\d)/g, ' 1/$1')
    .replace(/¾\s?\/?\s?4(?!\d)/g, ' 3/4')
    .replace(new RegExp(`(^|[^\\d/.])(12|13|14|18|23|34|38|58|78)(?= ?${UNIT1}(?![a-z]))`, 'gi'), (m, before, n) => before + PART[n])
    .replace(/(^|[^\d/.])([1-9])(12|13|14|23|34)(?= ?(?:cups|c\.|tsps?|tbsps?|teaspoons|tablespoons|pounds|lbs?)(?![a-z]))/gi, (m, before, n, f) => `${before}${n} ${PART[f]}`)
    .replace(/(^|[^\d/.])([1-9])(1\/[2348]|[23]\/[34])(?!\d)/g, '$1$2 $3')
    .trim();
}

/** Fix small reading mistakes, such as letters mistaken for digits: "35o degrees" -> "350 degrees". */
export function tidy(text) {
  return normalizeFractions(fixFractions(text
    .replace(/\beup(s?)\b/g, 'cup$1')
    .replace(/(^|\bof |\band )I (?=[a-z])/g, '$11 ')
    .replace(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]+/g, ' ').trim())) // stray non-English characters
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
    // Words split in two: "tom atoes", "medium - high"
    .replace(/\b([a-z]+) (?=([a-z]+)\b)/gi, (m, a, b) => {
      const known = !WORDS.has(a.toLowerCase()) && a.length + b.length > 4 && WORDS.has((a + b).toLowerCase());
      return known || /^m$/i.test(a) || (/[a-z]m$/.test(a) && /^(?:[b-z]|es|er|ing|ed|ent|ents)$/.test(b)) ? a : m; // it often adds a gap after a wide "m"
    })
    .replace(/\b(medium|all|bone|low|non|semi|extra|self|old|half|skin|store|fat)(?: -|- | - )(?=[a-z])/gi, '$1-')
    .replace(/([a-z]) -$/, '$1-')
    .replace(/ +([,;.])(?=\s|$)/g, '$1')
    .replace(/ {2,}/g, ' ');
}

/** Reader output -> boxes with handy edges, top to bottom. */
export function toItems(results) {
  return (results || [])
    .filter((r) => /[a-z0-9]/i.test(r.text || '')) // skip specks and patterns read as symbols
    .map(({ text, box: b }) => {
      const pad = Math.min(b.height * 0.4, b.width * 0.2); // the reader leaves a margin around the text
      return { text: tidy(text.trim()), l: b.x + pad, r: b.x + b.width - pad, cx: b.x + b.width / 2, cy: b.y + b.height / 2, h: b.height };
    })
    .sort((a, b) => a.cy - b.cy || a.l - b.l);
}
export const lineHeight = (items) => median(items.map((i) => i.h));

/** Everything on the page as plain text, one column after the other. */
export function layoutText(results) {
  const items = toItems(results);
  if (!items.length) return '';
  const lineH = lineHeight(items);
  return regionsOf(items, lineH).flatMap((r) => rowsOf(r, lineH)).map((l) => l.text).join('\n');
}
