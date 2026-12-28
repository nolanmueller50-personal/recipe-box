// Turn free-form recipe text (pasted, or read from a photo) into a recipe draft.
// Works for neat recipes ("Ingredients" / "Instructions" headings), for recipes
// without headings, and for a whole web page that was select-all + copied
// (it finds the recipe and leaves out the story, comments and nutrition facts).
import { normalizeFractions, parseDuration, parseQuantity } from './recipe-utils.js';

const TAIL = String.raw`\s*(?:\([^)]{0,40}\))?\s*:?\s*$`;
export const ING_HEAD = new RegExp(String.raw`^\s*(?:ingredients?(?: list)?|what you(?:'|’)?ll need|you(?:'|’)?ll need|you will need|shopping list)` + TAIL, 'i');
export const INS_HEAD = new RegExp(String.raw`^\s*(?:instructions?|directions?|method|preparation|procedure|steps|how to make(?: it)?|to make)` + TAIL, 'i');
export const NOTES_HEAD = new RegExp(String.raw`^\s*(?:notes?|recipe notes?|tips?|cook(?:'|’)?s notes?|variations?)` + TAIL, 'i');
export const SKIP_HEAD = /^\s*(?:nutrition(?:al)?(?: facts| info(?:rmation)?)?|equipment|(?:kitchen )?utensils|did you make (?:this|it)|comments?|reviews?|leave a (?:comment|review|reply)|rate this recipe|related recipes|(?:show )?nutrition facts|you (?:may|might) (?:also )?like|enter your email|newsletter|showing items|more recipes|(?:toggle )?cook mode|prevent screen|shop (?:this )?recipe|top tips?|keyword|course|cuisine|author|calories)\b.*$/i;
export const SERVES = /^\s*(?:serves|servings?|yield|yields|makes)\s*:?\s*(.+)$/i;
// "Prep time: 15 min", "Cook: 1 hour", "Ready in 30 minutes" (but not a step like "Bake for 10 minutes").
export const TIME = /^\s*(prep|preparation|cook|cooking|bake|baking|total|ready in)(?:\s*time\s*:?|\s*:|(?<=ready in))\s*(.+)$/i;
const UNITS = /\b(cups?|c\.|tbsps?|tablespoons?|tbs|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|grams?|g|kg|ml|l|liters?|litres?|pinch|dash|cloves?|cans?|packages?|pkg|sticks?|slices?|quarts?|qt|pints?|pt|gallons?|large|medium|small|whole|bunch|handful)\b/i;

const BULLET = /^\s*(?:[-–—•*·●○▪◦‣⁃▢□☐✓✔]|\[\s?\])\s*/;
const STEP_NUM = /^\s*(?:step\s*)?(\d{1,2})\s*[.):]\s*(?=\S)/i;
const STEP_WORD = /^\s*(?:step\s*)?(\d{1,2})\s*[.):]?\s*$/i; // "Step 1" or "1" on its own line

function cleanLine(line) {
  return normalizeFractions(line)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeIngredient(line) {
  const t = line.replace(BULLET, '');
  if (!t || t.length > 90) return false;
  if (parseQuantity(t)) return true;
  if (UNITS.test(t) && t.split(' ').length <= 8) return true;
  if (/^(salt|pepper|salt and pepper|.*to taste)$/i.test(t)) return true;
  return false;
}

function looksLikeStep(line) {
  if (STEP_NUM.test(line)) return true;
  const words = line.split(' ').length;
  return words >= 7 && /[a-z]/.test(line);
}

const stripBullet = (line) => line.replace(BULLET, '').trim();

export function mergeSteps(lines) {
  // Join lines that were wrapped (common with OCR and copy/paste from PDFs).
  const steps = [];
  const numbered = lines.some((l) => STEP_NUM.test(l));
  for (const raw of lines) {
    if (STEP_WORD.test(raw)) { steps.push(null); continue; } // marks a new step
    const isNumbered = STEP_NUM.test(raw);
    const isBullet = BULLET.test(raw);
    const text = raw.replace(STEP_NUM, '').replace(BULLET, '').trim();
    if (!text) continue;
    const prevIdx = steps.length - 1;
    const prev = steps[prevIdx];
    if (prev === null) { steps[prevIdx] = text; continue; }
    const isHeadingLine = /:$/.test(text) && text.length < 50;
    const continues = prev !== undefined && !isNumbered && !isBullet && !isHeadingLine && !/:$/.test(prev) && (
      numbered || !/[.!?)]$/.test(prev) || /^[a-z]/.test(text)
    );
    if (continues) steps[prevIdx] = prev + ' ' + text;
    else steps.push(text);
  }
  return steps.filter(Boolean);
}

function setTime(draft, label, value) {
  const minutes = parseDuration(value);
  if (!minutes) return false;
  const l = label.toLowerCase();
  if (l.startsWith('prep')) draft.prep_minutes ??= minutes;
  else if (l.startsWith('cook') || l.startsWith('bak')) draft.cook_minutes ??= minutes;
  else draft.total_minutes ??= minutes;
  return true;
}

/** When a page mentions "Ingredients" several times, pick the heading followed by the most ingredient-like lines. */
function bestIngredientHeading(lines) {
  let best = -1;
  let bestScore = 0;
  lines.forEach((l, i) => {
    if (!ING_HEAD.test(l)) return;
    let score = 0;
    for (let j = i + 1, seen = 0; j < lines.length && seen < 15; j++) {
      if (!lines[j]) continue;
      if (INS_HEAD.test(lines[j])) break;
      seen++;
      if (looksLikeIngredient(lines[j])) score++;
    }
    if (score >= bestScore) { best = i; bestScore = score; } // later wins ties: recipe cards sit below the story
  });
  return best;
}

/** Split "Makes 24 · Prep time: 15 min | Cook: 10 min" into separate lines. */
function splitMetaLine(line) {
  const isMeta = (p) => SERVES.test(p) || TIME.test(p);
  let parts = line.split(/\s+[·•|]\s+/);
  if (parts.length > 1 && parts.every((p) => p.length < 50) && parts.some(isMeta)) return parts;
  // Dashes are only treated as separators when two or more parts look like
  // servings/times, so "Serves 4 - 6" stays together.
  parts = line.split(/\s+[-–—]\s+/);
  if (parts.length > 1 && parts.every((p) => p.length < 50) && parts.filter(isMeta).length >= 2) return parts;
  return [line];
}

/** Fix common text-recognition mistakes in scanned recipes. */
export function cleanOcrText(text) {
  return String(text ?? '')
    .split('\n')
    .flatMap((line) => line
      // Bullets read as stray symbols in the middle of a line: "sugar « 2 eggs"
      .split(/\s+[«»¢©®•*+o0e]\s+(?=\d)/)
      // Numbered steps whose number was misread, run into the previous step: "F. o. Cream"
      .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[oO]\.\s+[A-Z])/)))
    .map((line) => line
      // Leading bullet misread as a symbol or letter: "¢ 1 cup", "e 3 cups"
      .replace(/^\s*[«»¢©®•*+~=_\-–—]{1,2}\s*(?=\S)/, '')
      .replace(/^\s*[eoc]\s+(?=\d)/i, '')
      // A step number misread as a letter ("o. Cream..."): keep it marked as a new step.
      .replace(/^\s*[oO]\.\s+(?=[A-Z])/, '0. ')
      // "11/2 cups" -> "1 1/2 cups"
      .replace(/^(\d)(1\/[234]|[23]\/[34])\b/, '$1 $2')
      // "2eggs" -> "2 eggs"
      .replace(/^(\d+(?:\/\d+)?)([a-zA-Z]{2,})/, '$1 $2'))
    .join('\n');
}

/**
 * Text read from a photo of just one part of a recipe ("ingredients" or
 * "instructions"), as a list. If the photo shows more than that part, only the
 * part asked for is used.
 */
export function parseSection(text, section) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const isIng = section === 'ingredients';
  if (lines.some((l) => ING_HEAD.test(l) || INS_HEAD.test(l))) {
    const found = parseRecipeText(text, { ocr: true })[section];
    if (found.length) return found;
  }
  const body = lines.filter((l) => !ING_HEAD.test(l) && !INS_HEAD.test(l));
  return parseRecipeText(`Photo\n${isIng ? 'Ingredients' : 'Instructions'}\n${body.join('\n')}`, { ocr: true })[section];
}

/** Tidy pasted text: email headers, recipes written as one paragraph, amounts on a line of their own. */
function preparePasted(input) {
  let subject = '';
  let lines = String(input ?? '').replace(/\r/g, '').split('\n');
  const first = lines.slice(0, 12).filter((l) => l.trim());
  if (first.filter((l) => /^\s*(?:from|to|sent|date|subject|cc|reply-to)\s*:/i.test(l)).length >= 2) {
    let seen = 0;
    lines = lines.filter((l) => {
      if (seen++ > 14) return true;
      const m = l.match(/^\s*(from|to|sent|date|subject|cc|reply-to)\s*:\s*(.*)$/i);
      if (!m) return !/^-+\s*(?:forwarded|original) message/i.test(l.trim());
      if (/subject/i.test(m[1])) subject = m[2].replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim();
      return false;
    });
  }
  lines = lines.filter((l) => !/^\s*sent from my \w+/i.test(l));
  const text = lines.join('\n')
    // "Tacos. Ingredients: 1 lb chicken, ... Directions: Cook ..." all in one paragraph
    .replace(/([^\n]*?[^\s,(])[ \t]+(ingredients|directions|instructions|method)\s*:[ \t]*(?=\S)/gi, '$1\n$2:\n')
    .replace(/^([ \t]*(?:ingredients|directions|instructions|method))\s*:[ \t]*(?=\S)/gim, '$1:\n')
    // "1½" on one line and "cups flour" on the next
    .replace(/^([ \t]*[\d¼½¾⅓⅔⅛⅜⅝⅞/ ]{1,6})\n(?:[ \t]*\n)?(?=[ \t]*[a-z(])/gm, '$1 ');
  return { text, subject };
}

/** "1 lb chicken, 1 packet seasoning, 8 tortillas" is three ingredients; "1 onion, diced" is one. */
function splitIngredientLine(line) {
  const parts = line.split(/[,;]\s+(?=(?:\d|an? |salt\b|pepper\b))/i);
  return parts.length >= 3 && parts.filter((p) => parseQuantity(p)).length >= 2 ? parts.map((p) => p.replace(/[.]$/, '')) : [line];
}

/** The recipe's name in a copied web page: usually repeated, near the ingredients, and not a menu item. */
function pageTitle(head) {
  const seen = new Map();
  head.forEach((l, i) => {
    if (l.length < 6 || l.length > 90 || l.split(' ').length < 2 || /[.!?]$|\b(?:sign (?:in|up)|log ?in|subscribe|newsletter|jump to|skip to|print|save|share|comments?|reviews?|cookies? policy|menu|search|rating|recipes$)\b/i.test(l)) return;
    const k = l.toLowerCase();
    const e = seen.get(k) || { line: l, n: 0 };
    e.n++;
    e.at = i;
    seen.set(k, e);
  });
  return [...seen.values()].filter((e) => e.n > 1).sort((a, b) => b.at - a.at)[0]?.line || '';
}

/** Parse plain recipe text into a draft recipe. Pass { ocr: true } for text read from a photo. */
export function parseRecipeText(input, { ocr = false, title = '' } = {}) {
  const draft = {
    title: '', description: '', image: null, servings: '', prep_minutes: null, cook_minutes: null,
    total_minutes: null, ingredients: [], instructions: [], notes: '', suggested_categories: [],
  };
  const { text, subject } = ocr ? { text: cleanOcrText(input), subject: '' } : preparePasted(input);
  const lines = text.replace(/\r/g, '').split('\n').map(cleanLine).flatMap(splitMetaLine);

  const ingStart = bestIngredientHeading(lines);
  const head = [];
  const ing = [];
  const ins = [];
  const notes = [];
  let section = 'head';
  let sawHeadings = false;

  lines.forEach((line, idx) => {
    if (!line) return;
    if (ingStart >= 0 && idx < ingStart) {
      // Everything before the recipe card: keep for title/description, but
      // still pick up "Servings: 4" style lines.
      const serves = line.match(SERVES);
      if (serves && line.length < 60) { draft.servings ||= serves[1].trim(); return; }
      const time = line.match(TIME);
      if (time && line.length < 60 && setTime(draft, time[1], time[2])) return;
      head.push(line);
      return;
    }
    if (idx === ingStart || (ingStart < 0 && ING_HEAD.test(line))) { section = 'ing'; sawHeadings = true; return; }
    if (section !== 'head' && ING_HEAD.test(line) && section !== 'skip') { section = 'ing'; return; }
    if (INS_HEAD.test(line)) { section = 'ins'; sawHeadings = true; return; }
    if (sawHeadings && NOTES_HEAD.test(line)) { section = 'notes'; return; }
    // Tabs next to the heading ("Ingredients | Nutrition | Units:") aren't the end of the list.
    if (section === 'ing' && !ing.length && /^(?:nutrition|units:?)$/i.test(line)) return;
    if (sawHeadings && SKIP_HEAD.test(line) && line.length < 60) { section = 'skip'; return; }
    if (section === 'skip') return;
    // "Ingredients: 2 eggs" (heading + content on one line)
    const inlineIng = line.match(/^\s*ingredients?\s*:\s*(.+)$/i);
    if (inlineIng) { section = 'ing'; sawHeadings = true; ing.push(inlineIng[1]); return; }
    const inlineIns = line.match(/^\s*(?:instructions?|directions?|method)\s*:\s*(.+)$/i);
    if (inlineIns) { section = 'ins'; sawHeadings = true; ins.push(inlineIns[1]); return; }

    const serves = line.match(SERVES);
    if (serves && line.length < 60) { draft.servings ||= serves[1].trim(); return; }
    const time = line.match(TIME);
    if (time && line.length < 60 && setTime(draft, time[1], time[2])) return;

    if (section === 'head') head.push(line);
    else if (section === 'ing') ing.push(line);
    else if (section === 'ins') ins.push(line);
    else if (section === 'notes') notes.push(line);
  });

  if (!sawHeadings) {
    // No headings: classify each line by its shape.
    // The first line is the name, unless the name is already known (an email's subject).
    const rest = head.splice((title || subject) && head[0] !== (title || subject) ? 0 : 1);
    let seenStep = false;
    for (const line of rest) {
      if (!seenStep && looksLikeIngredient(line)) ing.push(line);
      else if (looksLikeStep(line) || seenStep) { seenStep = true; ins.push(line); }
      else if (!ing.length) head.push(line);
      else ins.push(line);
    }
  }

  // "Directions" was labelled but the ingredients above it weren't: pick them out.
  if (sawHeadings && !ing.length) {
    const from = head.findIndex((l, i) => i > 0 && looksLikeIngredient(l));
    if (from > 0 && head.slice(from).filter(looksLikeIngredient).length >= 2) ing.push(...head.splice(from));
  }

  // Title: first short line of the header that isn't site chrome.
  const titleIdx = head.findIndex((l) => l.length <= 100 && /[a-z]/i.test(l) && !/^(jump to|skip to|print|pin|save|home|menu|search)\b/i.test(l));
  const known = title || subject || (head.length > 15 ? pageTitle(head) : '');
  if (known) {
    draft.title = known;
    const at = head.indexOf(known);
    if (at >= 0) head.splice(at, 1);
  } else if (titleIdx >= 0) {
    draft.title = head[titleIdx].replace(/^#+\s*/, '').replace(/[:.]$/, '');
    head.splice(titleIdx, 1);
  }
  // Only keep a short description; long text before the recipe is usually a story.
  const desc = head.join(' ').trim();
  draft.description = desc.length <= 300 && head.length <= 3 ? desc : '';

  // Ingredients: one per line. Wrapped lines (no number, start lowercase) join the previous one.
  for (const raw of ocr ? ing : ing.flatMap(splitIngredientLine)) {
    const line = stripBullet(raw);
    if (!line) continue;
    const prev = draft.ingredients[draft.ingredients.length - 1];
    if (prev !== undefined && /^[a-z(]/.test(line) && !parseQuantity(line) && !BULLET.test(raw) && !/:$/.test(prev) && !looksLikeIngredient(line)) {
      draft.ingredients[draft.ingredients.length - 1] = prev + ' ' + line;
    } else {
      draft.ingredients.push(line);
    }
  }
  // "1 In a pan…", "2 Mix…": step numbers copied without a dot.
  const bare = ins.filter((l) => /^\d{1,2} [A-Z]/.test(l));
  const counted = !ocr && bare.length > 1 && bare.every((l, i) => parseInt(l, 10) === i + 1);
  draft.instructions = mergeSteps(counted ? ins.map((l) => (bare.includes(l) ? l.replace(' ', '. ') : l)) : ins);
  if (!/[a-z\d]/i.test(draft.servings)) draft.servings = '';
  draft.servings = draft.servings.replace(/\s*(?:tap|hover|click)\b.*$/i, '');
  draft.notes = notes.join('\n');
  return draft;
}
