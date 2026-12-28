// Guess which of the person's categories a recipe belongs in.
const singular = (s) => s.toLowerCase().replace(/(ies)$/, 'y').replace(/(es|s)$/, '').trim();

// First match wins, so the more specific kinds come first.
const KINDS = [
  ['Main Dishes', /\b(?:pot pies?|shepherd'?s pie|cottage pie|pizza|crab cakes?|fish cakes?|meatloaf|dinner|main (?:course|dish)(?:es)?|mains?|entr[eé]es?|lasagn[ae]|casseroles?|enchiladas?|tacos?|burgers?|meatballs?|stir[- ]?fry|pot roast)\b/i],
  ['Soups & Stews', /\b(?:soups?|stews?|chil[il]i?|chowders?|bisque|gumbo|goulash)\b/i],
  ['Salads', /\b(?:salads?|(?:cole)?slaw)\b/i],
  ['Drinks', /\b(?:drinks?|cocktails?|smoothies?|lemonade|punch|margaritas?|milkshakes?|cocoa|eggnog)\b/i],
  ['Breakfast', /\b(?:breakfast|brunch|pancakes?|waffles?|omelet(?:te)?s?|granola|french toast|oatmeal(?! cookies?)|frittata|crepes?)\b/i],
  ['Appetizers', /\b(?:appeti[sz]ers?|starters?|dips?|salsa|guacamole|hummus|deviled eggs|snacks?)\b/i],
  ['Desserts', /\b(?:desserts?|\w*cakes?|cookies?|brownies?|pies?|pudding|ice cream|fudge|cobbler|crisp|candy|tarts?|frosting|blondies?|custard|truffles?|bars)\b/i],
  ['Breads', /\b(?:breads?|rolls?|biscuits?|muffins?|focaccia|baguettes?|buns?|scones?|cornbread|sourdough)\b/i],
  ['Sides', /\b(?:side(?: dish(?:es)?)?|sides|mashed potatoes|stuffing|baked beans)\b/i],
  ['Grilling', /\b(?:grill(?:ed|ing)?|bbq|barbecued?)\b/i],
  ['Main Dishes', /\b(?:chicken|beef|pork|salmon|shrimp|steaks?|roast|curry|pasta|spaghetti|turkey|ham|ribs|lunch)\b/i],
];

/** Ids of the categories that fit a draft recipe ({ title, suggested_categories }). */
export function guessCategories(draft, categories) {
  const ids = new Set();
  for (const s of draft.suggested_categories || []) {
    const k = singular(String(s));
    if (!k) continue;
    for (const c of categories) {
      const ck = singular(c.name);
      if (ck === k || ck.split(/\s*&\s*|\s+and\s+/).map(singular).includes(k)) ids.add(c.id);
    }
  }
  if (ids.size) return [...ids];
  for (const text of [draft.title || '', (draft.suggested_categories || []).join(', ')]) {
    for (const [name, re] of KINDS) {
      const cat = re.test(text) && categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (cat) return [cat.id];
    }
  }
  return [];
}
