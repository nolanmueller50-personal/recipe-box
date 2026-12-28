// AUTO-COPIED from public/js/lib/recipe-utils.js by scripts/sync-shared.js. Edit the original.
// Shared helpers used by both the browser and the server.
// Keep this file dependency-free (plain ES module).

const UNICODE_FRACTIONS = {
  '¼': '1/4', '½': '1/2', '¾': '3/4', '⅐': '1/7', '⅑': '1/9', '⅒': '1/10',
  '⅓': '1/3', '⅔': '2/3', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5',
  '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};

/** Replace unicode vulgar fractions ("1½") with ascii ("1 1/2"). */
export function normalizeFractions(text) {
  return String(text ?? '')
    .replace(/(\d)\s*([¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_, d, f) => `${d} ${UNICODE_FRACTIONS[f]}`)
    .replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (f) => UNICODE_FRACTIONS[f])
    .replace(/(\d)\s*⁄\s*(\d)/g, '$1/$2'); // fraction slash
}

/** A line such as "For the frosting:" is treated as a section heading. */
export function isHeading(line) {
  const t = String(line ?? '').trim();
  if (!t.endsWith(':')) return false;
  if (t.length > 60) return false;
  return !/^\s*[\d¼½¾⅓⅔⅛⅜⅝⅞]/.test(t);
}

export function headingText(line) {
  return String(line).trim().replace(/:$/, '');
}

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)`;
const QTY_RE = new RegExp(String.raw`^\s*(${NUM})(?:\s*(?:-|–|—|to)\s*(${NUM}))?(?=\s|[a-zA-Z]|$)`);

function parseNumber(s) {
  s = s.trim();
  s = /^\d{1,3}(?:,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.'); // "1,000" but also "1,5"
  let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return +m[1] + (+m[2] / +m[3]);
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return +m[2] === 0 ? NaN : +m[1] / +m[2];
  return parseFloat(s);
}

/**
 * Split an ingredient line into its leading quantity and the rest.
 * Returns { qty, qty2, rest } or null when the line has no leading number.
 */
export function parseQuantity(line) {
  const text = normalizeFractions(line);
  const m = text.match(QTY_RE);
  if (!m) return null;
  const qty = parseNumber(m[1]);
  const qty2 = m[2] ? parseNumber(m[2]) : null;
  if (!isFinite(qty)) return null;
  return { qty, qty2: isFinite(qty2) ? qty2 : null, rest: text.slice(m[0].length) };
}

const NICE_FRACTIONS = [
  [0, ''], [1 / 8, '1/8'], [1 / 6, '1/6'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'],
  [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [5 / 6, '5/6'], [7 / 8, '7/8'], [1, ''],
];

/** Format a number the way a cook would write it: 1.5 -> "1 1/2", 0.333 -> "1/3". */
export function formatQuantity(n) {
  if (!isFinite(n) || n <= 0) return String(n);
  let whole = Math.floor(n);
  const frac = n - whole;
  // Large amounts: round sensibly instead of using fractions.
  if (n >= 10) {
    const r = Math.round(n * 2) / 2; // nearest half
    return Number.isInteger(r) ? String(r) : `${Math.floor(r)} 1/2`;
  }
  let best = NICE_FRACTIONS[0];
  for (const f of NICE_FRACTIONS) {
    if (Math.abs(frac - f[0]) < Math.abs(frac - best[0])) best = f;
  }
  if (Math.abs(frac - best[0]) > 0.04) {
    // Not close to a kitchen fraction; fall back to a short decimal.
    return String(Math.round(n * 100) / 100);
  }
  if (best[0] === 1) { whole += 1; best = NICE_FRACTIONS[0]; }
  if (whole === 0) return best[1] || '0';
  return best[1] ? `${whole} ${best[1]}` : String(whole);
}

/** Scale the leading quantity of an ingredient line by `factor`. */
export function scaleIngredient(line, factor) {
  if (!factor || factor === 1 || isHeading(line)) return line;
  // "about 2 cups", "Juice of 1 lemon"
  const lead = normalizeFractions(line).match(LEAD);
  let text = lead ? lead[2] : line;
  const word = text.match(/^\s*(one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?=\s)/i);
  if (word) text = WORDS[word[1].toLowerCase()] + text.slice(word[0].length);
  const q = parseQuantity(text);
  if (!q) return line;
  let out = formatQuantity(q.qty * factor);
  if (q.qty2 != null) out += `–${formatQuantity(q.qty2 * factor)}`;
  return (lead ? lead[1] : '') + out + scaleRest(q.rest, factor, (q.qty2 ?? q.qty) * factor);
}

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const LEAD = /^(\s*(?:about|approx(?:\.|imately)?|roughly|scant|heaping|generous|(?:the )?(?:finely )?(?:grated )?(?:juice|zest|rind)(?: (?:and|&) (?:juice|zest))? of)\s+)(.+)$/i;
const MEASURE = String.raw`(?:cups?|c\.|tablespoons?|tbsps?|tbs|teaspoons?|tsps?|fluid ounces?|fl\.? ?oz|ounces?|oz|pounds?|lbs?|grams?|g|kilograms?|kg|milliliters?|millilitres?|ml|liters?|litres?|l|sticks?|quarts?|qt|pints?|pt)\b\.?`;
const AMOUNT = new RegExp(String.raw`(${NUM})(?=\s*-?${MEASURE})`, 'gi');
const PLURALS = /^(\s+)(cup|tablespoon|teaspoon|pound|ounce|clove|can|stick|slice|quart|pint|package|jar)(s?)\b(?!\.)/i;

/** The same amount given another way has to change too: "1 cup (240 ml)", "350g/12oz", "1/2 cup plus 2 tablespoons". */
function scaleRest(rest, factor, amount) {
  const scaleAll = (t) => t.replace(AMOUNT, (n) => formatQuantity(parseNumber(n) * factor));
  let r = rest
    .replace(new RegExp(String.raw`(\b(?:plus|and|or)\s+|\+\s*)(${NUM})(?=\s*${MEASURE})`, 'gi'), (_, w, n) => w + formatQuantity(parseNumber(n) * factor))
    .replace(new RegExp(String.raw`^(\s*${MEASURE}\s*/\s*)(${NUM})(?=\s*${MEASURE})`, 'i'), (_, w, n) => w + formatQuantity(parseNumber(n) * factor));
  // In brackets after a measurement it's a conversion. After "1 can" (or straight after
  // the number) it's the size of the can, which stays the same.
  r = r.replace(new RegExp(String.raw`(${MEASURE}\s*)(\([^)]*\))`, 'gi'), (all, m, inside) => (/each|apiece/i.test(inside) ? all : m + scaleAll(inside)));
  return r.replace(PLURALS, (_, sp, unit) => `${sp}${unit}${amount > 1 ? 's' : ''}`);
}

/** Scale a servings text: "Serves 4-6" doubled is "Serves 8–12". Returns null when it has no number. */
export function scaleServings(servings, factor) {
  const text = normalizeFractions(String(servings ?? ''));
  const num = String.raw`(\d+(?:\.\d+)?(?:\s+\d+/\d+)?)(?:\s*(?:-|–|—|to)\s*(\d+))?`;
  const m = text.match(new RegExp(num + String.raw`(?=\s*(?:servings?|people|persons?|portions?))`, 'i')) || text.match(new RegExp(num));
  if (!m) return null;
  const out = formatQuantity(parseNumber(m[1]) * factor) + (m[2] ? `–${formatQuantity(Number(m[2]) * factor)}` : '');
  return text.slice(0, m.index) + out + text.slice(m.index + m[0].length);
}

/** Pull the first number out of a servings string like "Serves 4-6" or "12 cookies". */
export function servingsNumber(servings) {
  const m = normalizeFractions(String(servings ?? '')).match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

/** 95 -> "1 hr 35 min" */
export function formatMinutes(min) {
  min = Math.round(Number(min));
  if (!min || min <= 0) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h} hr ${m} min`;
  if (h) return `${h} hr`;
  return `${m} min`;
}

/**
 * Parse durations in many shapes into minutes:
 * ISO-8601 "PT1H30M", "1 hr 30 min", "90 minutes", "1.5 hours", "45".
 */
export function parseDuration(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return value > 0 ? Math.round(value) : null;
  const s = String(value).trim();
  const iso = s.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
    const total = (+(iso[1] || 0)) * 1440 + (+(iso[2] || 0)) * 60 + (+(iso[3] || 0)) + (+(iso[4] || 0)) / 60;
    return total > 0 ? Math.round(total) : null;
  }
  let total = 0;
  let found = false;
  const re = /(\d+(?:\.\d+)?)\s*(d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?)\b/gi;
  let m;
  while ((m = re.exec(s))) {
    found = true;
    const n = parseFloat(m[1]);
    const unit = m[2][0].toLowerCase();
    total += unit === 'd' ? n * 1440 : unit === 'h' ? n * 60 : n;
  }
  if (found) return total > 0 ? Math.round(total) : null;
  if (/^\d+$/.test(s)) return parseInt(s, 10) || null;
  return null;
}
