// Turns text read from photos into a recipe, using where the text sits on the
// page as well as what it says. Cookbooks rarely print "Ingredients" and
// "Directions": the ingredients are a narrow column or a list in the middle of
// the page, below a story and above a page number. This sorts out which is which.
import { parseQuantity } from './recipe-utils.js';
import { layoutText, toItems, lineHeight, regionsOf, rowsOf } from './ocr-layout.js';
import { ING_HEAD, INS_HEAD, NOTES_HEAD, SKIP_HEAD, SERVES, TIME, mergeSteps, parseRecipeText, parseSection } from './text-parse.js';

const STEP_NUM = /^\s*(?:step\s*)?\(?\d{1,2}\s*[.):]\s*(?=[A-Z"“(]|$)/i;
const SUBHEAD = /^(?:for (?:the )?[a-z]|to (?:serve|finish|garnish)\b:?$|(?:topping|filling|frosting|icing|glaze|sauce|dressing|marinade|crust|dough|batter|garnish)s?:?$)/i;
const CREDIT = /^[-–—~]?\s*(?:(?:mrs?|ms|miss|dr)\b\.?|submitted by|from the kitchen of|recipe (?:by|from))\s*[A-Z]|^[-–—]\s*[A-Z][a-z]*\s+[A-Za-z. ]+$/i;
const VERB = /^(?:(?:then|now|next|first|finally|meanwhile|gently|carefully|slowly|quickly|lightly|immediately)[,]?\s+)?(?:add|adjust|allow|arrange|assemble|bake|baste|beat|blanch|blend|boil|braise|break|bring|broil|brown|brush|chill|chop|combine|cook|cool|core|cover|cream|crush|cut|dice|discard|dissolve|divide|dot|drain|dredge|drizzle|drop|dust|fill|flip|fold|form|fry|garnish|grate|grease|grill|heat|in an?|in the|invert|knead|ladle|layer|let|line|lower|make|marinate|mash|measure|melt|microwave|mix|moisten|parboil|pat|peel|place|poach|position|pour|preheat|prepare|press|process|puree|put|reduce|refrigerate|remove|repeat|reserve|return|rinse|roast|roll|rub|saut[eé]|scald|scatter|scoop|scrape|sear|season|serve|set|shape|shred|sift|simmer|skim|slice|soak|spoon|spread|sprinkle|steam|stir|strain|stuff|taste|tear|thaw|thin|tie|toast|top|toss|transfer|trim|turn|unmold|using|warm|wash|when|while|once|after|whip|whisk|wipe|wrap|to (?:make|serve|prepare|assemble|finish))\b/i;
const AMOUNT_WORD = /^(?:(?:a|an|one|two|three|four|five|six|eight|ten|twelve|half) (?:\S+ )?(?:cup|pinch|dash|handful|few|splash|drizzle|clove|can|pound|ounce|teaspoon|tablespoon|stick|package|bunch|dozen|large|medium|small|egg|onion)|(?:pinch|dash|handful|splash|juice|zest|grated zest|squeeze) (?:of )?|(?:kosher|sea|table|coarse|flaky)? ?salt\b|freshly ground|(?:black |white )?pepper\b|cooking spray|nonstick)/i;
const NOT_AMOUNT = /^\d[\d\s/.,–-]*(?:to \d+ ?)?(?:more )?(?:minutes?|mins?|hours?|hrs?|seconds?|degrees|°|times|days?|percent|%|inch(?:es)? (?:apart|thick|deep|long))/i;

const words = (t) => t.split(/\s+/).length;
const ended = (t) => /[.!?]["”')\]]?$/.test(t);
const isMeta = (t) => t.length < 90 && (SERVES.test(t) || TIME.test(t) || t.split(/\s+[·•|]\s+/).some((p) => SERVES.test(p) || TIME.test(p)));
const isCaps = (t) => /[A-Z]{3}/.test(t) && !/[a-z]/.test(t);
const isAmount = (t) => {
  if (STEP_NUM.test(t) || NOT_AMOUNT.test(t)) return false;
  const q = parseQuantity(t);
  return q ? /[a-z]/i.test(q.rest) : AMOUNT_WORD.test(t) && t.length < 70 && !/\.\s+[A-Z]/.test(t);
};

/** How many of the sentences tell you to do something. */
function instructing(text) {
  const s = text.replace(STEP_NUM, '').split(/(?<=[.!?])\s+/).filter((x) => words(x) > 1);
  return s.length ? s.filter((x) => VERB.test(x)).length / s.length : 0;
}

/** Remove page numbers, and the chapter name printed next to them. */
function dropPageNumbers(items, lineH) {
  const isNo = (i) => /^\W*\d{1,4}\W*$/.test(i.text) && i.h < lineH * 1.6;
  const drop = new Set();
  for (const edge of [items, [...items].reverse()]) {
    // Only what sits at the very top or bottom of the page.
    const limit = edge[0].cy;
    const near = edge.filter((i) => Math.abs(i.cy - limit) < lineH * 3);
    for (const no of near.filter(isNo)) {
      const row = near.filter((i) => i !== no && Math.abs(i.cy - no.cy) < lineH * 1.6);
      if (row.some((i) => i.l > no.l && i.l - no.r < lineH * 2 && !isCaps(i.text))) continue; // an amount or step number
      drop.add(no);
      row.filter((i) => i.text.length < 45 && !ended(i.text) && !isAmount(i.text) && (isCaps(i.text) || i.h < lineH * 0.95)).forEach((i) => drop.add(i));
    }
  }
  return items.filter((i) => !drop.has(i));
}

/** Large step numbers printed beside the text: put them back on the first line of the step. */
function attachStepNumbers(items, lineH) {
  const out = [];
  // A tall number may have caught a letter or two of the text beside it ("2 P").
  const nums = items.filter((i) => /^\d{1,2}[.)]?$/.test(i.text) || (i.h > lineH * 1.4 && /^\d{1,2}\W?\s?[a-z]{0,3}$/i.test(i.text)));
  const taken = new Set();
  for (const n of nums) {
    const line = items.filter((i) => !nums.includes(i) && i.l > n.cx && i.l - n.r < lineH * 3 && Math.abs(i.cy - n.cy) < Math.max(n.h, lineH) * 0.75 && words(i.text) > 2 && /^[A-Z"“]/.test(i.text))
      .sort((a, b) => a.cy - b.cy)[0];
    if (!line) continue;
    line.text = `${parseInt(n.text, 10)}. ${line.text}`;
    taken.add(n);
  }
  for (const i of items) if (!taken.has(i)) out.push(i);
  return out;
}

const couldBeTitle = (i) => i.text.length <= 70 && /[a-z]{3}/i.test(i.text) && !isMeta(i.text) && !isAmount(i.text) && !STEP_NUM.test(i.text)
  && !ING_HEAD.test(i.text) && !INS_HEAD.test(i.text) && !NOTES_HEAD.test(i.text) && !SKIP_HEAD.test(i.text) && !SUBHEAD.test(i.text) && !CREDIT.test(i.text) && !/[.,;:]$/.test(i.text);

/** "Hot Cross Buns", "BEET SALAD": a few words, nearly all starting with a capital. */
function looksLikeName(t) {
  const w = t.split(/\s+/).filter((x) => x.length > 3 || /^[A-Z]/.test(x));
  return couldBeTitle({ text: t }) && words(t) <= 8 && w.length > 0 && !VERB.test(isCaps(t) ? '' : t) && (isCaps(t) || w.every((x) => /^[("“]?[A-Z]/.test(x)));
}

/** Recipe names on the page: the biggest text, or a line in capitals. Wrapped names are joined. */
function findTitles(items, lineH) {
  // Long lines on a curled page have tall boxes too, so the letters must also be wide.
  const letter = (i) => (i.r - i.l) / i.text.length;
  const usual = items.map(letter).sort((a, b) => a - b)[items.length >> 1];
  const named = (t) => {
    const w = t.split(/\s+/).filter((x) => x.length > 3);
    return isCaps(t) || w.filter((x) => /^\W?[A-Z]/.test(x)).length >= w.length * 0.6;
  };
  const big = items.filter((i) => couldBeTitle(i) && (named(i.text) || i.h > lineH * 1.9) && i.h > lineH * 1.3 && letter(i) > usual * 1.15);
  let picks = big;
  if (big.length) {
    const top = Math.max(...big.map((i) => i.h));
    picks = big.filter((i) => i.h > top * 0.72);
  } else {
    picks = items.filter((i) => couldBeTitle(i) && isCaps(i.text) && i.text.replace(/[^A-Z]/g, '').length >= 5);
  }
  const titles = [];
  for (const i of picks) {
    const last = titles[titles.length - 1];
    if (last && i.cy - last.cy < Math.max(i.h, last.h) * 1.7 && i.l < last.r + lineH * 3 && i.r > last.l - lineH * 3) {
      last.items.push(i); last.cy = i.cy; last.l = Math.min(last.l, i.l); last.r = Math.max(last.r, i.r);
    } else titles.push({ items: [i], first: i.cy, cy: i.cy, h: i.h, l: i.l, r: i.r });
  }
  return titles.map((t) => ({ ...t, text: rowsOf(t.items, lineH).map((r) => r.text).join(' ') }));
}

function join(a, b) {
  // "medium-" + "high" keeps its hyphen; "but-" + "ter" was only split to fit the line.
  if (/[a-z]-$/i.test(a)) return /\b(?:medium|all|bone|low|non|semi|extra|self|old|half|skin|store|fat|[a-z]+-[a-z]+|\d+)-$/i.test(a) ? a + b : a.slice(0, -1) + b;
  return `${a} ${b}`;
}

/** Sort one column's lines into ingredients, paragraphs and headings. */
function classify(lines, forced, below = []) {
  const out = [];
  const right = Math.max(...lines.map((l) => l.r));
  const left = Math.min(...lines.map((l) => l.l));
  const gaps = lines.slice(1).map((l, i) => l.cy - lines[i].cy).filter((g) => g > 0).sort((a, b) => a - b);
  const pitch = gaps[gaps.length >> 2] || 0;
  let prev = null;
  let mode = forced; // set by a printed heading
  lines.forEach((l, n) => {
    const t = l.text;
    const last = out[out.length - 1];
    const gap = prev ? l.cy - prev.cy : 0;
    const charW = prev ? (prev.r - prev.l) / Math.max(1, prev.text.length) : 0;
    // The line above had room for this word, so the line break was on purpose.
    const roomLeft = prev ? right - prev.r > charW * (t.split(' ')[0].length + 2) : true;
    prev = l;
    const push = (role, text = t) => out.push({ role, text, y: l.cy });
    if (ING_HEAD.test(t)) { mode = 'ing'; push('head'); return; }
    if (INS_HEAD.test(t)) { mode = 'ins'; push('head'); return; }
    // The next recipe's name, printed no bigger than the rest of the page.
    if ((!last || last.role === 'notes' || last.role === 'meta' || (last.role === 'prose' && ended(last.text))) && looksLikeName(t) && l.r - l.l < (right - left) * 0.8
      && [...lines.slice(n + 1), ...below].slice(0, 4).some((x) => isAmount(x.text) || ING_HEAD.test(x.text) || (isCaps(t) && VERB.test(x.text)))) { mode = null; push('title'); return; }
    if (NOTES_HEAD.test(t)) { mode = 'notes'; push('head'); return; }
    if (SKIP_HEAD.test(t) && words(t) < 5) { mode = 'skip'; push('head'); return; }
    if (mode === 'skip') return;
    if (mode === 'notes') { if (last?.role === 'notes' && !roomLeft) last.text = join(last.text, t); else push('notes'); return; }
    if (isMeta(t)) { push('meta'); return; }
    if (CREDIT.test(t) && words(t) < 9) { push('notes'); return; }
    const unfinished = last?.role === 'prose' && !ended(last.text);
    if (STEP_NUM.test(t)) { push('prose'); return; }
    // "freshly ground" / "black pepper": the rest of a wrapped ingredient, not a new one.
    if (last?.role === 'ing' && /^[a-z]/.test(t) && !parseQuantity(t) && !roomLeft) { last.text = join(last.text, t); return; }
    if (mode !== 'ins' && !unfinished && isAmount(t)) { push('ing'); return; }
    if (mode !== 'ins' && !unfinished && SUBHEAD.test(t) && words(t) < 7 && !ended(t)) { push('sub'); return; }
    if (last?.role === 'ing') {
      if (/^[a-z(&]/.test(t) && (!roomLeft || gap < pitch * 1.12) && !(mode !== 'ing' && VERB.test(t) && ended(t))) { last.text = join(last.text, t); return; }
      if (t.length < 48 && !ended(t) && !VERB.test(t)) { push('ing'); return; }
    }
    if (mode === 'ing' && t.length < 60 && !ended(t)) { push('ing'); return; }
    const newParagraph = gap > pitch * 1.8 || (ended(last?.text || '') && (gap > pitch * 1.28 || roomLeft));
    if (last?.role === 'prose' && !newParagraph) last.text = join(last.text, t); else push('prose');
  });
  return { out, mode: mode === 'skip' ? null : mode };
}

const headingCase = (t) => (isCaps(t) ? t[0] + t.slice(1).toLowerCase() : t).replace(/:?$/, ':');

/** One photo -> a list of { role, text }, with the title and any second recipe marked. */
function readPage(results) {
  let items = toItems(results);
  if (!items.length) return [];
  const lineH = lineHeight(items);
  items = attachStepNumbers(dropPageNumbers(items, lineH), lineH);
  if (!items.length) return [];
  const titles = findTitles(items, lineH);
  const inTitle = new Set(titles.flatMap((t) => t.items));
  const rest = items.filter((i) => !inTitle.has(i));
  // Names down the page with ingredients under each one: several recipes.
  const starts = titles.filter((t, n) => {
    const next = titles[n + 1]?.first ?? Infinity;
    return rest.filter((i) => i.cy > t.cy && i.cy < next && isAmount(i.text)).length >= 2;
  });
  const several = starts.length > 1 && starts.every((t, n) => !n || t.first > starts[n - 1].cy + lineH * 3);
  const sections = several
    ? starts.map((t, n) => ({ title: t.text, items: rest.filter((i) => i.cy > (n ? t.first : -Infinity) && i.cy < (starts[n + 1]?.first ?? Infinity)) }))
    : [{ title: titles[0]?.text || '', items: rest }];
  return sections.flatMap((s) => {
    const found = [{ title: s.title, parts: [] }];
    let mode = null;
    const regions = regionsOf(s.items, lineH).map((r) => rowsOf(r, lineH)).filter((r) => r.length);
    for (const [n, lines] of regions.entries()) {
      // A heading only carries on into the next column for the directions.
      const r = classify(lines, mode === 'ins' ? mode : null, regions[n + 1]);
      for (const p of r.out) {
        const now = found[found.length - 1];
        if (p.role !== 'title') now.parts.push(p);
        // The first name on a page without a bigger one belongs to the text around it.
        else if (!now.title && !now.parts.length) now.title = p.text;
        else found.push({ title: p.text, parts: [] });
      }
      mode = r.mode;
    }
    return found.filter((f) => f.parts.some((p) => p.role === 'ing' || p.role === 'prose') || found.length === 1);
  });
}

/**
 * Build recipes from one or more photos. `pages` is the reader's output for each
 * photo. Several photos are taken to be one recipe that continues; when a page
 * holds more than one recipe, the rest are returned after it.
 */
export function recipesFromPhotos(pages) {
  const read = pages.map(readPage).filter((p) => p.length);
  const first = { title: read.map((p) => p[0].title).find(Boolean) || '', parts: read.flatMap((p) => p[0].parts) };
  return [first, ...read.flatMap((p) => p.slice(1))].map(build);
}

function build({ title, parts }) {
  const firstIng = parts.findIndex((p) => p.role === 'ing');
  const meta = parts.filter((p) => p.role === 'meta').map((p) => p.text);
  const draft = parseRecipeText(['Recipe', ...meta].join('\n'), { ocr: true });
  Object.assign(draft, { title, description: '', ingredients: [], instructions: [], notes: '' });
  const intro = [];
  const steps = [];
  let underDirections = false;
  const told = parts.some((p) => p.role === 'prose' && instructing(p.text) >= 0.3);
  parts.forEach((p, i) => {
    if (p.role === 'head') { underDirections = INS_HEAD.test(p.text); return; }
    if (p.role === 'ing') draft.ingredients.push(p.text.replace(/^[-–—•*·●▪□☐]\s*/, ''));
    else if (p.role === 'sub') { if (parts.slice(i + 1).some((x) => x.role === 'ing')) draft.ingredients.push(headingCase(p.text)); }
    else if (p.role === 'notes') draft.notes += (draft.notes ? '\n' : '') + p.text;
    else if (p.role === 'prose') {
      const before = i < firstIng || firstIng < 0;
      const story = told && p.text.length > 100 && !instructing(p.text); // a headnote printed beside or below
      if (underDirections || STEP_NUM.test(p.text) || (!before && !story) || instructing(p.text) >= 0.3) steps.push(p.text); else intro.push(p.text);
    }
  });
  if (!draft.title) {
    const at = intro.findIndex((t) => t.length <= 70 && !ended(t));
    if (at >= 0) [draft.title] = intro.splice(at, 1);
  }
  const about = intro.join(' ');
  draft.description = about.length <= 600 ? about : '';
  // A chapter name at the bottom of the page isn't a step.
  while (steps.length > 1 && isCaps(steps[steps.length - 1]) && words(steps[steps.length - 1]) <= 4 && !ended(steps[steps.length - 1])) steps.pop();
  draft.instructions = mergeSteps(steps);
  return draft;
}

/** Just the ingredients or just the instructions, from photos of that part. */
export function sectionFromPhotos(pages, section) {
  const recipes = recipesFromPhotos(pages);
  const best = recipes.sort((a, b) => b[section].length - a[section].length)[0];
  if (best?.[section].length) return best[section];
  return parseSection(pages.map(layoutText).join('\n'), section);
}
