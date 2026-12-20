// Extract a recipe from a web page's HTML.
// Order of attempts:
//   1. schema.org Recipe in JSON-LD (used by nearly every big recipe site)
//   2. schema.org Recipe in microdata (itemprop attributes)
//   3. Known recipe-card plugins (WP Recipe Maker, Tasty, etc.)
//   4. Generic "Ingredients" / "Instructions" headings followed by lists
import * as cheerio from 'cheerio';
import { parseDuration, normalizeFractions } from '../../public/js/lib/recipe-utils.js';

const ENTITY_DECODER = cheerio.load('');

/** Turn a value that may contain HTML / entities into clean text. */
export function cleanText(value) {
  if (value == null) return '';
  let s = String(value);
  if (/[<&]/.test(s)) s = ENTITY_DECODER('<div>' + s.replace(/<br\s*\/?>/gi, '\n') + '</div>').text();
  return s.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function oneLine(value) {
  return cleanText(value).replace(/\s*\n\s*/g, ' ').trim();
}

function asArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function hasType(node, type) {
  return asArray(node?.['@type']).some((t) => String(t).toLowerCase().endsWith(type.toLowerCase()));
}

/** Find every object with @type Recipe anywhere inside parsed JSON-LD. */
export function findRecipeNodes(data, out = [], depth = 0) {
  if (!data || typeof data !== 'object' || depth > 12) return out;
  if (Array.isArray(data)) {
    for (const d of data) findRecipeNodes(d, out, depth + 1);
    return out;
  }
  if (hasType(data, 'Recipe')) out.push(data);
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) {
    if (data[key] && typeof data[key] === 'object') findRecipeNodes(data[key], out, depth + 1);
  }
  return out;
}

function parseJsonLoose(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Some sites put raw newlines/tabs inside strings, or trailing commas.
    try {
      return JSON.parse(text.replace(/[\n\r\t]/g, ' ').replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

function imageUrl(img, baseUrl) {
  const list = asArray(img);
  for (const item of list) {
    let url = null;
    if (typeof item === 'string') url = item;
    else if (item && typeof item === 'object') url = item.url || item.contentUrl || item['@id'];
    if (url && typeof url === 'string') {
      try {
        return new URL(url, baseUrl).href;
      } catch { /* ignore */ }
    }
  }
  return null;
}

function flattenInstructions(value) {
  const out = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') {
      // A single string may hold every step separated by newlines or numbered.
      const text = cleanText(v);
      const parts = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 1 && /\b2[.)]\s/.test(parts[0]) && /^\s*1[.)]\s/.test(parts[0])) {
        for (const p of parts[0].split(/\s*(?=\b\d{1,2}[.)]\s)/)) {
          const s = p.replace(/^\d{1,2}[.)]\s*/, '').trim();
          if (s) out.push(s);
        }
      } else {
        for (const p of parts) out.push(p.replace(/^(?:step\s*)?\d{1,2}[.):]\s*/i, ''));
      }
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') {
      if (hasType(v, 'HowToSection')) {
        const name = oneLine(v.name);
        if (name) out.push(name.endsWith(':') ? name : name + ':');
        walk(v.itemListElement ?? v.steps);
        return;
      }
      if (v.itemListElement && !v.text) { walk(v.itemListElement); return; }
      const text = v.text ?? v.description ?? v.name;
      if (text) walk(String(text));
    }
  };
  walk(value);
  return out.filter((s) => s && s.length > 1);
}

function yieldText(y) {
  const list = asArray(y).map((v) => oneLine(v)).filter(Boolean);
  if (!list.length) return '';
  // Prefer the most descriptive one ("12 cookies" over "12").
  return list.sort((a, b) => b.length - a.length)[0];
}

function keywordList(v) {
  return asArray(v)
    .flatMap((x) => String(x).split(','))
    .map((s) => oneLine(s))
    .filter(Boolean);
}

/** Convert a schema.org Recipe object into our recipe draft shape. */
export function recipeFromSchema(node, baseUrl) {
  const ingredients = asArray(node.recipeIngredient ?? node.ingredients)
    .flatMap((i) => (typeof i === 'string' ? [i] : [i?.text ?? i?.name ?? '']))
    .map((s) => normalizeFractions(oneLine(s)))
    .filter(Boolean);
  const instructions = flattenInstructions(node.recipeInstructions);
  const author = asArray(node.author).map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean)[0];
  return {
    title: oneLine(node.name || node.headline),
    description: cleanText(node.description),
    image: imageUrl(node.image ?? node.thumbnailUrl, baseUrl),
    servings: yieldText(node.recipeYield ?? node.yield),
    prep_minutes: parseDuration(node.prepTime),
    cook_minutes: parseDuration(node.cookTime),
    total_minutes: parseDuration(node.totalTime),
    ingredients,
    instructions,
    notes: '',
    author: author ? oneLine(author) : '',
    suggested_categories: [
      ...keywordList(node.recipeCategory),
      ...keywordList(node.recipeCuisine),
      ...keywordList(node.keywords),
    ],
  };
}

function scoreDraft(d) {
  return (d.title ? 1 : 0) + Math.min(d.ingredients.length, 5) + Math.min(d.instructions.length, 5);
}

function fromJsonLd($, baseUrl) {
  const nodes = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const data = parseJsonLoose($(el).contents().text());
    if (data) findRecipeNodes(data, nodes);
  });
  const drafts = nodes.map((n) => recipeFromSchema(n, baseUrl)).filter((d) => d.ingredients.length || d.instructions.length);
  drafts.sort((a, b) => scoreDraft(b) - scoreDraft(a));
  return drafts[0] || null;
}

function fromMicrodata($, baseUrl) {
  const scope = $('[itemtype*="schema.org/Recipe" i]').first();
  if (!scope.length) return null;
  const prop = (name) => scope.find(`[itemprop="${name}"]`);
  const val = (el) => {
    const $el = $(el);
    return $el.attr('content') || $el.attr('datetime') || $el.text();
  };
  const ingredients = prop('recipeIngredient').add(prop('ingredients')).map((_, el) => normalizeFractions(oneLine(val(el)))).get().filter(Boolean);
  let instructions = [];
  prop('recipeInstructions').each((_, el) => {
    const $el = $(el);
    const items = $el.find('li');
    if (items.length) items.each((__, li) => instructions.push(oneLine($(li).text())));
    else instructions.push(...flattenInstructions(cleanText($el.html())));
  });
  instructions = instructions.filter(Boolean);
  if (!ingredients.length && !instructions.length) return null;
  const imgEl = prop('image').first();
  return {
    title: oneLine(val(prop('name').first())),
    description: oneLine(val(prop('description').first())),
    image: imgEl.length ? imageUrl(imgEl.attr('src') || imgEl.attr('content') || imgEl.attr('href'), baseUrl) : null,
    servings: oneLine(val(prop('recipeYield').first())),
    prep_minutes: parseDuration(val(prop('prepTime').first())),
    cook_minutes: parseDuration(val(prop('cookTime').first())),
    total_minutes: parseDuration(val(prop('totalTime').first())),
    ingredients,
    instructions,
    notes: '',
    suggested_categories: keywordList(val(prop('recipeCategory').first())),
  };
}

function listItems($, container) {
  const out = [];
  $(container).find('li').each((_, li) => {
    const t = normalizeFractions(oneLine($(li).text()));
    if (t) out.push(t);
  });
  return out;
}

function fromPlugins($) {
  const plugins = [
    { ing: '.wprm-recipe-ingredients-container', ins: '.wprm-recipe-instructions-container', title: '.wprm-recipe-name' },
    { ing: '.tasty-recipes-ingredients', ins: '.tasty-recipes-instructions', title: '.tasty-recipes-title' },
    { ing: '.mv-create-ingredients', ins: '.mv-create-instructions', title: '.mv-create-title' },
    { ing: '.ERSIngredients', ins: '.ERSInstructions', title: '.ERSName' },
    { ing: '.recipe-ingredients', ins: '.recipe-instructions', title: '.recipe-title' },
  ];
  for (const p of plugins) {
    const ingredients = listItems($, p.ing);
    const instructions = listItems($, p.ins);
    if (ingredients.length && instructions.length) {
      return { title: oneLine($(p.title).first().text()), ingredients, instructions };
    }
  }
  return null;
}

const ING_HEAD = /^(ingredients?|what you('|’)?ll need|you('|’)?ll need|shopping list)\b/i;
const INS_HEAD = /^(instructions?|directions?|method|preparation|steps|how to make( it)?)\b/i;

function fromHeadings($) {
  let ingredients = [];
  let instructions = [];
  $('h1,h2,h3,h4,h5,h6,strong,b,p').each((_, el) => {
    const text = oneLine($(el).text());
    if (text.length > 40) return;
    const isIng = ING_HEAD.test(text);
    const isIns = INS_HEAD.test(text);
    if (!isIng && !isIns) return;
    // Find the next list after this heading.
    let node = $(el).closest('h1,h2,h3,h4,h5,h6,p').length ? $(el).closest('h1,h2,h3,h4,h5,h6,p') : $(el);
    for (let i = 0; i < 6 && node.length; i++) {
      node = node.next();
      const list = node.is('ul,ol') ? node : node.find('ul,ol').first();
      if (list.length) {
        const items = listItems($, list);
        if (isIng && !ingredients.length) ingredients = items;
        if (isIns && !instructions.length) instructions = items;
        break;
      }
    }
  });
  if (ingredients.length && instructions.length) return { ingredients, instructions };
  return null;
}

function metaContent($, ...names) {
  for (const n of names) {
    const v = $(`meta[property="${n}"]`).attr('content') || $(`meta[name="${n}"]`).attr('content');
    if (v) return v.trim();
  }
  return '';
}

/**
 * Extract a recipe from HTML. Returns a draft (possibly with empty lists if
 * nothing was found) plus `found: boolean`.
 */
export function extractRecipeFromHtml(html, baseUrl) {
  const $ = cheerio.load(html);
  const pageTitle = oneLine(metaContent($, 'og:title', 'twitter:title') || $('title').first().text());
  const pageImage = metaContent($, 'og:image', 'twitter:image');
  const siteName = oneLine(metaContent($, 'og:site_name', 'application-name'));
  const pageDescription = oneLine(metaContent($, 'og:description', 'description'));

  let draft = fromJsonLd($, baseUrl) || fromMicrodata($, baseUrl);
  let method = draft ? 'structured' : null;
  if (!draft) {
    const found = fromPlugins($) || fromHeadings($);
    if (found) {
      method = 'page';
      draft = {
        title: found.title || '',
        description: '',
        image: null,
        servings: '',
        prep_minutes: null,
        cook_minutes: null,
        total_minutes: null,
        notes: '',
        suggested_categories: [],
        ...found,
      };
    }
  }
  const base = draft || {
    title: '', description: '', image: null, servings: '', prep_minutes: null, cook_minutes: null,
    total_minutes: null, ingredients: [], instructions: [], notes: '', suggested_categories: [],
  };
  if (!base.title) base.title = pageTitle.replace(/\s*[|–—-]\s*[^|–—-]+$/, '').trim() || pageTitle;
  if (!base.image && pageImage) {
    try { base.image = new URL(pageImage, baseUrl).href; } catch { /* ignore */ }
  }
  if (!base.description) base.description = pageDescription;
  let host = '';
  try { host = new URL(baseUrl).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
  base.source_name = siteName || host;
  base.source_url = baseUrl;
  base.found = Boolean(draft && (base.ingredients.length || base.instructions.length));
  base.method = method;
  return base;
}

/** Visible text of a page, for the AI fallback. */
export function pageText(html) {
  const $ = cheerio.load(html);
  $('script,style,noscript,svg,iframe,nav,footer,header,form,aside').remove();
  return cleanText($('body').text()).slice(0, 60000);
}
