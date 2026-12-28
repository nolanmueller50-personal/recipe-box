// Adds up the same ingredient from different recipes: "2 cups flour" and
// "1 cup flour, sifted" become "3 cups flour". Things that might not be the same
// ("brown sugar" and "sugar", a can of tomatoes and fresh ones) stay apart.
import { normalizeFractions, parseQuantity, formatQuantity } from './recipe-utils.js';

// Measurements that can be added together share a kind.
const UNITS = [
  [/^(?:teaspoons?|tsps?)\b\.?/i, 'spoon', 1], [/^(?:tablespoons?|tbsps?|tbs)\b\.?/i, 'spoon', 3], [/^(?:t)\b\.?/, 'spoon', 1], [/^(?:T)\b\.?/, 'spoon', 3],
  [/^(?:cups?|c)\b\.?/i, 'spoon', 48], [/^(?:fluid ounces?|fl\.? ?oz)\b\.?/i, 'spoon', 6], [/^(?:pints?|pts?)\b\.?/i, 'spoon', 96],
  [/^(?:quarts?|qts?)\b\.?/i, 'spoon', 192], [/^(?:gallons?|gal)\b\.?/i, 'spoon', 768],
  [/^(?:ounces?|oz)\b\.?/i, 'ounce', 1], [/^(?:pounds?|lbs?)\b\.?/i, 'ounce', 16],
  [/^(?:kilograms?|kilos?|kgs?)\b\.?/i, 'gram', 1000], [/^(?:grams?|gr?)\b\.?/i, 'gram', 1],
  [/^dozen\b/i, 'count', 12],
  [/^(?:milliliters?|millilitres?|ml)\b\.?/i, 'ml', 1], [/^(?:liters?|litres?|l)\b\.?/i, 'ml', 1000],
];
const COUNTED = /^(cloves?|sticks?|slices?|bunch(?:es)?|heads?|stalks?|ribs?|sprigs?|pinch(?:es)?|dash(?:es)?|handfuls?|ears?|fillets?|strips?|cubes?|sheets?|leaves|leaf)\b\.?/i;
const PACKED = /^(cans?|jars?|packages?|pkgs?|packets?|envelopes?|bags?|box(?:es)?|bottles?|containers?|cartons?|tins?|tubes?|loaf|loaves|tubs?|blocks?)\b\.?/i;
const SHORT = { pkg: 'package', tin: 'can' };

const PREP = String.raw`(?:finely|roughly|coarsely|thinly|thickly|freshly|lightly|very)`;
const DONE = String.raw`(?:chopped|diced|minced|sliced|grated|shredded|crushed|cubed|peeled|softened|melted|beaten|sifted|packed|chilled|divided|halved|quartered|julienned|rinsed|drained|trimmed|seeded|cored|pitted|torn|mashed|squeezed|separated|deveined|toasted)`;
const SIZE = /\b(?:extra[- ]large|large|medium(?:[- ]sized?)?|small|big|jumbo|heaping|level|scant|generous|about|approximately)\b/gi;

/** "tomatoes" -> "tomato", "berries" -> "berry", "asparagus" and "molasses" stay. */
function singular(w) {
  if (w.length < 4 || /(?:ss|us|is|asses|hummus|couscous)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.length > 5 ? w.slice(0, -3) + 'y' : w.slice(0, -1);
  if (/(?:leaves|loaves|halves)$/.test(w)) return w.slice(0, -3) + 'f';
  if (/(?:oes|ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  return w.endsWith('s') ? w.slice(0, -1) : w;
}
function pluralName(name) {
  const m = name.match(/^(.*?)([a-z]+)$/i);
  if (!m || singular(m[2].toLowerCase()) !== m[2].toLowerCase() || /(?:s|broccoli|spinach|celery|garlic|lettuce|bacon|corn|fish|shrimp|salmon|chicken|beef|pork)$/i.test(m[2])) return name;
  const w = m[2];
  if (/[^aeiou]y$/i.test(w)) return m[1] + w.slice(0, -1) + 'ies';
  return m[1] + w + (/(?:tomato|potato|[sx]|ch|sh)$/i.test(w) ? 'es' : 's');
}

/** What a line on the list says: how much, of what. */
export function readItem(text) {
  const line = normalizeFractions(text).replace(/\s+/g, ' ').trim()
    .replace(/^(?:a|an|one)\s+(?=(?:small |large |big |generous )?(?:pinch|dash|handful|clove|can|cup|bunch|head)\b)/i, '1 ')
    .replace(/^pinch\b/i, '1 pinch')
    .replace(/\bboneless,\s*skinless\b/i, 'boneless skinless')
    .replace(/\bfreshly (?:ground|cracked) (?=(?:black |white )?pepper)/i, '');
  const q = parseQuantity(line);
  let rest = (q ? q.rest : line).trim();
  let unit = '';
  let kind = 'count';
  let size = 1;
  let pack = '';
  if (q) {
    // "1 (14 oz) can tomatoes", "2 14-oz cans tomatoes": the size is part of what it is.
    const sized = rest.match(/^(?:\(([^)]*)\)|(\d[\d./]*[- ]?(?:ounces?|oz|g|ml|pounds?|lbs?)\b\.?))\s*/i);
    if (sized && PACKED.test(rest.slice(sized[0].length))) { pack = (sized[1] || sized[2]).toLowerCase().replace(/ounces?/g, 'oz').replace(/[\s.-]+/g, ''); rest = rest.slice(sized[0].length); }
    const bare = rest.replace(SIZE, '').trim();
    const u = UNITS.find(([re]) => re.test(rest));
    const p = PACKED.exec(rest);
    const c = COUNTED.exec(bare);
    if (u) { [, kind, size] = u; unit = rest.match(u[0])[0]; rest = rest.slice(unit.length); }
    else if (p) {
      unit = singular(p[1].toLowerCase());
      unit = SHORT[unit] || unit;
      kind = `pack ${unit}`;
      rest = rest.slice(p[0].length);
      const after = rest.match(/^\s*\(([^)]*\d[^)]*)\)/);
      if (after && !pack) { pack = after[1].toLowerCase().replace(/ounces?/g, 'oz').replace(/each|[\s.-]+/g, ''); rest = rest.slice(after[0].length); }
    } else if (c) { unit = singular(c[1].toLowerCase()); kind = unit; rest = bare.slice(c[0].length); }
  }
  // A second amount ("1 cup plus 2 tbsp flour", "350g/12oz beef") can't be added up safely.
  const mixed = Boolean(q) && /^\s*(?:plus|\+|\/|-|or\b|and\s+\d)/i.test(rest);
  let name = rest.replace(/\([^)]*\)/g, ' ').replace(/^\s*of\s+/i, '');
  const either = /\bor\b/i.test(name);
  name = name.split(/,|;| - | – /)[0]
    .replace(/\b(?:to taste|as needed|for (?:serving|garnish|dusting|greasing|frying|topping|sprinkling|the pan)|at room temperature|optional|if desired|or more|or so)\b.*$/i, '')
    .replace(/\s+/g, ' ').trim();
  // Fresh "chopped onion" is an onion, but a can of "diced tomatoes" is not a can of "crushed tomatoes".
  if (!kind.startsWith('pack')) name = name.replace(SIZE, ' ').replace(new RegExp(String.raw`\b(?:${PREP}\s+)?${DONE}\b(?:\s+(?:and|&)\s+${DONE}\b)?`, 'gi'), ' ').replace(/\s+/g, ' ').trim();
  if (kind === 'count') {
    // "3 garlic cloves" is "3 cloves garlic"
    const m = name.match(/^(garlic|celery)\s+(cloves?|stalks?|ribs?)$/i);
    if (m && q) { unit = kind = singular(m[2].toLowerCase()); name = m[1]; }
  }
  const key = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9% ]+/g, ' ').trim().split(/\s+/).map(singular).join(' ');
  const alone = !key || mixed || either;
  return { text, name, key: alone ? null : `${key}|${kind.startsWith('pack') ? `${kind}|${pack}` : ''}`, qty: q?.qty ?? null, qty2: q?.qty2 ?? null, kind, size, unit, pack };
}

const amount = (a, b) => (b > a ? `${formatQuantity(a)}–${formatQuantity(b)}` : formatQuantity(a));
const many = (unit, n) => (n > 1 ? (/(?:ch|sh|x)$/.test(unit) ? `${unit}es` : unit === 'leaf' || unit === 'loaf' ? `${unit.slice(0, -1)}ves` : `${unit}s`) : unit);
/** An amount there is a measuring cup or spoon for: halves always, thirds and quarters for cups. */
const neat = (n, parts) => parts.some((p) => { const k = Math.round(n * p); return k > 0 && Math.abs(k / p - n) <= n * 0.02; });

function say(kind, low, high) {
  const pick = (options) => {
    const fits = options.filter(([, size, least, most]) => high / size >= least && high / size <= most);
    return fits.find(([, size, , , parts]) => neat(low / size, parts) && neat(high / size, parts)) || fits[0];
  };
  if (kind === 'spoon' || kind === 'ounce') {
    const [name, size] = pick(kind === 'spoon'
      ? [['cup', 48, 0.25, Infinity, [3, 4]], ['tbsp', 3, 1, 16, [2]], ['tsp', 1, 0, 12, [4, 3]]]
      : [['lb', 16, 1, Infinity, [4, 3]], ['oz', 1, 0, 40, [2]]]);
    return `${amount(low / size, high / size)} ${name === 'cup' ? many(name, high / size) : name}`;
  }
  if (kind === 'gram' || kind === 'ml') {
    const big = high >= 1000;
    const f = (n) => String(big ? Math.round(n / 10) / 100 : Math.round(n));
    return `${f(low)}${high > low ? `–${f(high)}` : ''} ${big ? (kind === 'gram' ? 'kg' : 'L') : kind === 'gram' ? 'g' : 'ml'}`;
  }
  return amount(low, high);
}

/**
 * Group list items that are the same thing. Returns, in the order they were added,
 * [{ text, items }]. `text` is the total; `items` are the lines it came from.
 */
export function combineItems(items) {
  const groups = new Map();
  items.forEach((item, n) => {
    const read = readItem(item.text);
    const key = read.key || `alone ${n}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ item, read });
  });
  return [...groups.values()].map((group) => {
    const list = group.map((g) => g.item);
    if (group.length === 1) return { text: list[0].text, items: list };
    const reads = group.map((g) => g.read);
    const sums = new Map(); // kind -> { low, high, unit, pack }
    for (const r of reads) {
      if (r.qty == null) continue;
      const s = sums.get(r.kind) || { low: 0, high: 0, unit: r.unit, pack: r.pack };
      s.low += r.qty * r.size;
      s.high += (r.qty2 ?? r.qty) * r.size;
      sums.set(r.kind, s);
    }
    const { name } = reads[0];
    if (!sums.size) return { text: name, items: list };
    let word = name;
    const count = sums.get('count');
    if (count && count.high > 1) word = reads.map((r) => r.name).find((x) => pluralName(x) === x) || pluralName(name);
    const parts = [...sums].map(([kind, s]) => {
      if (kind.startsWith('pack')) return `${amount(s.low, s.high)}${s.pack ? ` (${reads.map((r) => r.text.match(/\(([^)]*\d[^)]*)\)/)?.[1]).find(Boolean) || s.pack})` : ''} ${many(s.unit, s.high)}`;
      if (['spoon', 'ounce', 'gram', 'ml', 'count'].includes(kind)) return say(kind, s.low, s.high);
      return `${amount(s.low, s.high)} ${many(s.unit, s.high)}`;
    });
    const some = reads.some((r) => r.qty == null) ? ', plus some extra' : '';
    return { text: `${parts.join(' + ')} ${word}${some}`, items: list };
  });
}
