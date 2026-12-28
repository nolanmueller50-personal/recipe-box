// Finds the cooking times in a step: "Bake for 25 to 30 minutes" -> a 25-minute timer.
import { normalizeFractions, parseQuantity } from './recipe-utils.js';

const N = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)`;
const WORD = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'forty-five': 45 };
const WORDS = new RegExp(String.raw`\b(${Object.keys(WORD).sort((a, b) => b.length - a.length).join('|')})(?=(?:\s+(?:to|or)\s+\S+)?[\s-]+(?:minutes?|mins?|hours?|hrs?|seconds?|secs?)\b)`, 'gi');
const UNIT = String.raw`(hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?)\b\.?`;
const TIME = new RegExp(String.raw`(?<![\d/.])(${N})(?:\s*(?:-|–|—|to|or)\s*(${N}))?[\s-]*${UNIT}(?:\s*(?:and|,)?\s*(${N})[\s-]*(minutes?|mins?|seconds?|secs?)\b\.?)?`, 'gi');

const secondsIn = (unit) => (/^h/i.test(unit) ? 3600 : /^m/i.test(unit) ? 60 : 1);
const num = (s) => parseQuantity(`${s} x`)?.qty ?? NaN;

/** 5400 -> "1 hr 30 min", 90 -> "1 min 30 sec" */
export function spokenTime(s) {
  s = Math.round(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [h && `${h} hr`, m && `${m} min`, s % 60 && `${s % 60} sec`].filter(Boolean).join(' ') || '0 sec';
}

/** 65 -> "1:05", 3700 -> "1:01:40" */
export function clockTime(s) {
  s = Math.max(0, Math.ceil(s));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Times in a step, as [{ seconds, label }]. With a range, the timer uses the shorter time so nothing burns. */
export function stepTimes(text) {
  const t = normalizeFractions(text)
    .replace(/\bhalf an hour\b/gi, '30 minutes')
    .replace(/\b(an|one) hour and a half\b/gi, '1 1/2 hours')
    .replace(/\b(\w+|\d+) and a half (hours|minutes)\b/gi, (all, n, u) => (WORD[n.toLowerCase()] || /^\d+$/.test(n) ? `${WORD[n.toLowerCase()] || n} 1/2 ${u}` : all))
    .replace(WORDS, (w) => String(WORD[w.toLowerCase()]))
    .replace(/(\d (?:to|or) )([a-z-]+)(?=[\s-]+(?:minutes?|mins?|hours?|hrs?|seconds?)\b)/gi, (all, a, w) => (WORD[w.toLowerCase()] ? a + WORD[w.toLowerCase()] : all));
  const found = [];
  for (const m of t.matchAll(TIME)) {
    const size = secondsIn(m[3]);
    const extra = m[4] && secondsIn(m[5]) < size ? num(m[4]) * secondsIn(m[5]) : 0;
    const low = num(m[1]) * size + extra;
    const high = m[2] ? num(m[2]) * size + extra : low;
    if (!(low >= 5) || low > 24 * 3600) continue;
    const label = high > low ? (high % 60 || low % 60 ? `${spokenTime(low)} – ${spokenTime(high)}` : high < 3600 ? `${low / 60}–${high / 60} min` : `${spokenTime(low)} – ${spokenTime(high)}`) : spokenTime(low);
    if (!found.some((f) => f.label === label)) found.push({ seconds: Math.round(low), label });
  }
  return found.slice(0, 4);
}
