// Small printed fractions are the easiest thing on a page to misread, and a wrong
// amount ruins a recipe. The reader has no character for ⅓, ⅔ or ⅛ and tends to
// answer ½. So the start of each ingredient is read again: stretched, and with the
// top and bottom number on their own. This decides what the fraction really is.

const SMALL = '(?:cup|tsp|tbsp|teaspoon|tablespoon|pint|quart|c|t)';
const NOUN = new RegExp(`^(\\W*[\\dIl½¼¾²³/%.\\s]{0,7}?)\\s*(?=(${SMALL})(s?)\\b)`, 'i');
const ODD = /[½¼¾²³/%]/;
const TOPS = { 2: [1], 3: [1, 2], 4: [1, 3], 8: [1, 3, 5, 7] };

/** The amount at the start of a line, or null if there's nothing to double-check. */
export function fractionToCheck(text) {
  const m = text.match(NOUN);
  if (m) {
    const amount = m[1].trim();
    if (/^(?:\d+ )?\d\/[2348]$/.test(amount) && (!m[3] || amount.includes(' '))) return null; // already clear
    return { amount: m[1], one: !m[3] && m[2].length > 1, unit: true };
  }
  const other = text.match(/^\W{0,2}[\d½¼¾²³/%]{1,5}(?=\s?[a-z(])/i);
  return other && ODD.test(other[0]) && !/^\d\/[2348]$/.test(other[0]) 
    ? { amount: other[0], one: /^\s?(?:small |medium |large )?(?:lemon|lime|orange|onion|apple|banana|avocado|cucumber|bunch|stick|head|loaf|pound|package|bell pepper)\b/i.test(text.slice(other[0].length)), unit: false } : null;
}

const plain = (s) => s.replace(/²/g, '2').replace(/³/g, '3').replace(/%/g, '/').replace(/¼/g, '1/4').replace(/¾/g, '3/4').replace(/[Il]/g, '1').replace(/[^\d½/]/g, '');

/**
 * reads: the amount as read each time. bottom/top: { text, confidence } for the
 * two halves of the fraction. one: the unit is singular ("cup"), so the amount is
 * at most 1. wide: there's room for a whole number before the fraction.
 * Returns the corrected amount, or null to leave it as it was.
 */
export function decideFraction({ reads, bottom, top, one, wide, unit = true }) {
  const zs = reads.map(plain).filter(Boolean);
  // Both halves read clearly, although the line itself didn't show a fraction.
  const both = bottom?.confidence >= 0.9 && top?.confidence >= 0.8 && TOPS[Number(bottom.text)]?.includes(Number(top.text.replace(/\D/g, '')))
    && (one || zs.some((z) => /^\d{3}$/.test(z)));
  if (!both && !reads.some((r) => ODD.test(r)) && !(one && zs.some((z) => /^(?:1[2348]|23|34|38|58|78)$/.test(z)))) return null;
  const sure = (r) => r && r.confidence >= 0.75 && /^\W*[2348]\W*$/.test(r.text) && Number(r.text.replace(/\D/g, ''));
  let d = sure(bottom);
  if (!d) {
    const votes = zs.map((z) => (z.length > 1 ? z.match(/[2348]$/)?.[0] : null)).filter(Boolean);
    d = Number(votes.sort((a, b) => votes.filter((v) => v === b).length - votes.filter((v) => v === a).length)[0]) || (zs.some((z) => z.includes('½')) ? 2 : 0);
  }
  if (!d) return null;
  let whole = '';
  if (!one && (unit || wide)) {
    const clean = zs.some((z) => new RegExp(`^[${TOPS[d].join('')}]/${d}$`).test(z));
    const firsts = zs.filter((z) => /^\d(?:½|[1357]\/?\d|\d{2}|2\/3)/.test(z) || (!clean && wide && /^\d/.test(z))).map((z) => z[0]);
    if (firsts.length) [whole] = firsts.sort((a, b) => firsts.filter((v) => v === b).length - firsts.filter((v) => v === a).length);
  }
  let n = 0;
  const t = top?.confidence >= 0.8 && Number((top.text.match(/^\W*(\d)\W*$/) || [])[1]);
  if (t && TOPS[d].includes(t)) n = t;
  else {
    const tops = zs.map((z) => (whole && z[0] === whole ? z.slice(1) : z)).map((z) => (z[0] === '½' ? 1 : Number(z[0]))).filter((x) => TOPS[d].includes(x));
    n = tops.sort((a, b) => tops.filter((v) => v === b).length - tops.filter((v) => v === a).length)[0] || 1;
  }
  return `${whole ? `${whole} ` : ''}${n}/${d}`;
}
