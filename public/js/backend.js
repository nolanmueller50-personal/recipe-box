// Data layer on top of Supabase.
// The screens call `backend(path, options)` with simple REST-style paths
// (e.g. GET /api/recipes, POST /api/recipes/5/cooks); this file turns those
// into Supabase database, storage, auth and function calls.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { parseRecipeText, parseSection } from './lib/text-parse.js';
import { recipesFromPhotos, sectionFromPhotos } from './lib/photo-recipe.js';
import { layoutText } from './lib/ocr-layout.js';
import { tidyDraft } from './lib/tidy-draft.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const BUCKET = 'photos';
const CONTENT_FIELDS = ['title', 'description', 'servings', 'prep_minutes', 'cook_minutes', 'total_minutes', 'ingredients', 'instructions'];
const DEFAULT_CATEGORIES = ['Breakfast', 'Appetizers', 'Soups & Stews', 'Salads', 'Main Dishes', 'Sides', 'Breads', 'Desserts', 'Drinks', 'Grilling'];

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (m) => new HttpError(400, m);
const notFound = (what = 'Recipe') => new HttpError(404, `${what} not found.`);

// ---------- small helpers ----------
function str(v, max = 2000) {
  if (v == null) return '';
  return String(v).replace(/\u0000/g, '').trim().slice(0, max);
}
function strList(v, maxItems = 300, maxLen = 2000) {
  if (typeof v === 'string') v = v.split('\n');
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);
}
function minutes(v) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}
function intIn(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function check({ data, error }, friendly) {
  if (error) {
    console.warn(error);
    if (error.code === 'PGRST116') throw notFound();
    if (error.code === '23505') throw new HttpError(409, 'You already have one with that name.');
    throw new HttpError(error.status || 500, friendly || 'Something went wrong saving that. Please try again.');
  }
  return data;
}

/** Supabase returns at most 1,000 rows at a time, so big recipe boxes are read in parts. */
async function allRows(query) {
  const size = 1000;
  const rows = [];
  for (let from = 0; ; from += size) {
    const part = check(await query().range(from, from + size - 1));
    rows.push(...part);
    if (part.length < size) return rows;
  }
}

/** For searching: lower case, and "jalapeno" also finds "jalapeño". */
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- session ----------
let currentUser = null; // { id, email, name }

async function sessionUser() {
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}

async function requireUid() {
  const u = await sessionUser();
  if (!u) throw new HttpError(401, 'Please log in.');
  return u.id;
}

async function loadMe() {
  const u = await sessionUser();
  if (!u) { currentUser = null; return null; }
  const { data } = await sb.from('profiles').select('name').eq('id', u.id).maybeSingle();
  currentUser = { id: u.id, email: u.email, name: data?.name || u.user_metadata?.name || '' };
  return currentUser;
}

function authMessage(error) {
  const m = String(error?.message || '');
  if (/invalid login credentials/i.test(m)) return new HttpError(401, 'Email or password is incorrect.');
  if (/already registered|already been registered|user already exists/i.test(m)) return new HttpError(409, 'An account with that email already exists. Try logging in.');
  if (/rate limit|too many/i.test(m) || error?.status === 429) return new HttpError(429, 'Too many tries. Please wait a few minutes and try again.');
  if (/password/i.test(m) && /(weak|short|at least|characters)/i.test(m)) return bad('Password must be at least 8 characters.');
  if (/email.*(invalid|valid)/i.test(m)) return bad('Please enter a valid email address.');
  if (/not confirmed/i.test(m)) return bad('Please confirm your email address first (check your inbox).');
  if (/same.*password|different from the old/i.test(m)) return bad('Please choose a password different from your current one.');
  return new HttpError(error?.status || 400, m || 'Something went wrong. Please try again.');
}

export function siteBase() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

// ---------- photos ----------
const signed = new Map(); // path -> { url, until }
const SIGN_SECONDS = 6 * 3600;

const isStoragePath = (v) => typeof v === 'string' && /^[0-9a-f-]{36}\/[\w.-]+$/i.test(v);

/** Turn a signed photo URL back into its storage path. */
function toStoragePath(v) {
  if (isStoragePath(v)) return v;
  const m = String(v || '').match(/\/storage\/v1\/object\/sign\/photos\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

async function signPaths(paths) {
  const now = Date.now();
  const need = [...new Set(paths.filter((p) => isStoragePath(p) && !(signed.get(p)?.until > now)))];
  if (need.length) {
    const parts = [];
    for (let i = 0; i < need.length; i += 500) parts.push(need.slice(i, i + 500));
    const found = await Promise.all(parts.map((p) => sb.storage.from(BUCKET).createSignedUrls(p, SIGN_SECONDS)));
    for (const d of found.flatMap((x) => x.data || [])) if (d.signedUrl) signed.set(d.path, { url: d.signedUrl, until: now + (SIGN_SECONDS - 600) * 1000 });
  }
}
const displayUrl = (v) => (isStoragePath(v) ? signed.get(v)?.url || null : v || null);

const IMAGE_TYPES = [
  ['jpg', 'image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', 'image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['gif', 'image/gif', (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ['webp', 'image/webp', (b) => b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50],
  ['avif', 'image/avif', (b) => String.fromCharCode(...b.slice(4, 11)) === 'ftypavi'],
];
async function sniff(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (b.length < 12) return null;
  const t = IMAGE_TYPES.find(([, , test]) => test(b));
  return t ? { ext: t[0], mime: t[1] } : null;
}

async function uploadBlob(uid, blob) {
  const type = await sniff(blob);
  if (!type) throw bad('That file is not a supported image (use JPG, PNG, WebP or GIF).');
  if (blob.size > 15 * 1024 * 1024) throw bad('That photo is too large (15 MB max).');
  const path = `${uid}/${crypto.randomUUID()}.${type.ext}`;
  check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: type.mime, cacheControl: '31536000' }), "Couldn't upload that photo. Please try again.");
  return path;
}

function removePhotos(uid, paths) {
  const own = paths.filter((p) => isStoragePath(p) && p.startsWith(uid + '/'));
  if (own.length) sb.storage.from(BUCKET).remove(own).catch(() => {});
}

/** Save a recipe's picture: keep our own photos, download pictures from recipe websites. */
async function resolveImage(uid, image) {
  const v = str(image, 3000);
  if (!v) return null;
  const path = toStoragePath(v);
  if (path) return path.startsWith(uid + '/') ? path : null;
  if (/^data:image\//.test(v)) {
    try { return await uploadBlob(uid, await (await fetch(v)).blob()); } catch { return null; }
  }
  if (/^https?:\/\//i.test(v)) {
    try {
      const { data, error } = await sb.functions.invoke('import-recipe', { body: { image: v } });
      if (!error && data?.base64) {
        const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
        return await uploadBlob(uid, new Blob([bytes], { type: data.type }));
      }
    } catch { /* keep the link */ }
    return v;
  }
  return null;
}

// ---------- recipes ----------
async function categoriesFor() {
  const rows = check(await sb.from('categories').select('id, name, recipe_categories(count)').order('name'));
  return rows
    .map((c) => ({ id: c.id, name: c.name, count: c.recipe_categories?.[0]?.count ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

async function hydrate(id) {
  const { data, error } = await sb.from('recipes')
    .select('*, recipe_categories(categories(id, name)), cook_logs(id, cooked_on, rating, note, created_at)')
    .eq('id', id).maybeSingle();
  if (error || !data) throw notFound();
  await signPaths([data.image, ...(data.scans || [])]);
  const cats = (data.recipe_categories || []).map((x) => x.categories).filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const cooks = (data.cook_logs || []).sort((a, b) => (b.cooked_on.localeCompare(a.cooked_on)) || b.id - a.id);
  const { recipe_categories, cook_logs, ...r } = data;
  return {
    ...r,
    image: displayUrl(r.image),
    scans: (r.scans || []).map(displayUrl).filter(Boolean),
    categories: cats,
    cooks,
  };
}

async function rawRecipe(id) {
  if (!/^\d+$/.test(String(id))) throw notFound();
  const { data } = await sb.from('recipes').select('*').eq('id', id).maybeSingle();
  if (!data) throw notFound();
  return data;
}

function cleanRecipeInput(body, uid) {
  const scans = strList(body.scans, 20, 3000).map(toStoragePath).filter((p) => p && p.startsWith(uid + '/'));
  return {
    title: str(body.title, 200) || 'Untitled recipe',
    description: str(body.description, 5000),
    source_url: /^https?:\/\//i.test(str(body.source_url)) ? str(body.source_url, 2000) : null,
    source_name: str(body.source_name, 200) || null,
    source_type: ['url', 'photo', 'text', 'manual', 'backup', 'share'].includes(body.source_type) ? body.source_type : 'manual',
    servings: str(body.servings, 100),
    prep_minutes: minutes(body.prep_minutes),
    cook_minutes: minutes(body.cook_minutes),
    total_minutes: minutes(body.total_minutes),
    ingredients: strList(body.ingredients, 300, 500),
    instructions: strList(body.instructions, 200, 5000),
    notes: str(body.notes, 20000),
    rating: intIn(body.rating, 0, 5, 0),
    favorite: Boolean(body.favorite),
    scans,
  };
}

function snapshot(d) {
  const o = {};
  for (const f of CONTENT_FIELDS) o[f] = d[f];
  return o;
}

async function setCategories(recipeId, ids) {
  if (!Array.isArray(ids)) return;
  check(await sb.from('recipe_categories').delete().eq('recipe_id', recipeId));
  const own = new Set((await categoriesFor()).map((c) => c.id));
  const rows = [...new Set(ids.map(Number))].filter((id) => own.has(id)).slice(0, 50).map((category_id) => ({ recipe_id: recipeId, category_id }));
  if (rows.length) check(await sb.from('recipe_categories').insert(rows));
}

async function insertRecipe(uid, d, image, categoryIds, original, createdAt) {
  const row = { ...d, image, original: original || snapshot(d) };
  if (createdAt) { row.created_at = createdAt; row.updated_at = createdAt; }
  const { id } = check(await sb.from('recipes').insert(row).select('id').single());
  await setCategories(id, categoryIds);
  return id;
}

// Kept for a moment so typing in the search box doesn't download everything again.
// Any change made here clears it (see `backend`).
let listCache = null; // { until, data }
function recipeRows() {
  if (listCache && listCache.until > Date.now()) return listCache.data;
  const data = Promise.all([allRows(() => sb.from('recipes')
    .select('id, title, image, scans, rating, favorite, total_minutes, prep_minutes, cook_minutes, source_name, created_at, updated_at, ingredients, description, notes, recipe_categories(category_id), cook_logs(cooked_on)').order('id')), categoriesFor()]);
  const mine = { until: Date.now() + 20000, data };
  listCache = mine;
  data.catch(() => { if (listCache === mine) listCache = null; });
  return data;
}

async function listRecipes(query) {
  const [rows, cats] = await recipeRows();
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  let list = rows.map((r) => {
    const dates = (r.cook_logs || []).map((c) => c.cooked_on).sort();
    return {
      ...r,
      category_ids: (r.recipe_categories || []).map((x) => x.category_id),
      last_cooked: dates[dates.length - 1] || null,
      cook_count: dates.length,
    };
  });
  const total = list.length;
  const uncategorized = list.filter((r) => !r.category_ids.length).length;
  const q = plain(str(query.get('q'), 200));
  if (q) {
    const words = q.split(/\s+/).filter(Boolean).slice(0, 8);
    list = list.filter((r) => {
      const hay = [r.title, (r.ingredients || []).join(' '), r.description, r.notes, r.source_name || '', ...r.category_ids.map((id) => catName.get(id) || '')].map(plain).join('\n');
      return words.every((w) => hay.includes(w));
    });
  }
  const category = query.get('category');
  if (category === 'none') list = list.filter((r) => !r.category_ids.length);
  else if (category) list = list.filter((r) => r.category_ids.includes(Number(category)));
  if (query.get('favorite') === '1') list = list.filter((r) => r.favorite);
  const az = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  const sorts = {
    newest: (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id,
    oldest: (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
    az,
    rating: (a, b) => b.rating - a.rating || az(a, b),
    cooked: (a, b) => (b.last_cooked || '').localeCompare(a.last_cooked || '') || az(a, b),
    updated: (a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id,
  };
  list.sort(sorts[query.get('sort')] || sorts.newest);
  // A recipe that is just a photo of a card shows that photo.
  const picture = (r) => r.image || r.scans?.[0] || null;
  await signPaths(list.map(picture));
  return {
    total,
    uncategorized,
    recipes: list.map((r) => ({
      id: r.id, title: r.title, image: displayUrl(picture(r)), rating: r.rating, favorite: r.favorite,
      total_minutes: r.total_minutes, prep_minutes: r.prep_minutes, cook_minutes: r.cook_minutes,
      source_name: r.source_name, created_at: r.created_at, last_cooked: r.last_cooked, cook_count: r.cook_count,
      categories: r.category_ids.map((id) => catName.get(id)).filter(Boolean),
    })),
  };
}

/**
 * Give many recipes a new set of categories. `wanted` maps recipe id -> category ids.
 * New links are added before old ones are removed, so a dropped connection never leaves a recipe with less than it had.
 */
async function setManyCategories(wanted) {
  const own = new Set((await categoriesFor()).map((c) => c.id));
  const ids = [...wanted.keys()];
  const before = new Map(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    for (const r of await allRows(() => sb.from('recipe_categories').select('recipe_id, category_id').in('recipe_id', part).order('recipe_id').order('category_id'))) before.get(r.recipe_id).push(r.category_id);
  }
  const add = [];
  const drop = new Map(); // category id -> recipe ids
  for (const [id, cats] of wanted) {
    const now = new Set(before.get(id));
    const next = new Set(cats.filter((c) => own.has(c)));
    for (const c of next) if (!now.has(c)) add.push({ recipe_id: id, category_id: c });
    for (const c of now) if (!next.has(c)) drop.set(c, [...(drop.get(c) || []), id]);
  }
  for (let i = 0; i < add.length; i += 500) check(await sb.from('recipe_categories').insert(add.slice(i, i + 500)));
  for (const [c, recipes] of drop) {
    for (let i = 0; i < recipes.length; i += 200) check(await sb.from('recipe_categories').delete().eq('category_id', c).in('recipe_id', recipes.slice(i, i + 200)));
  }
  return before;
}

// ---------- meal plan ----------
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));
const planFactor = (v) => { const n = Number(v); return n > 0 && n <= 100 ? Math.round(n * 1000) / 1000 : 1; };

// Until the meal_plan table has been added to the database, the plan is kept on this
// device. It moves to the account by itself the first time the table is there.
const noTable = (error) => error?.code === 'PGRST205' || error?.code === '42P01';
const planKey = (uid) => `rb-plan-${uid}`;
const localPlan = (uid) => { try { return JSON.parse(localStorage.getItem(planKey(uid))) || []; } catch { return []; } };
const saveLocalPlan = (uid, rows) => {
  try { localStorage.setItem(planKey(uid), JSON.stringify(rows)); } catch { throw bad("This browser won't let the site save the plan. Private browsing may be on."); }
};
let planPlace = null; // { uid, device }
async function planOnDevice(uid) {
  if (planPlace?.uid === uid) return planPlace.device;
  const { error } = await sb.from('meal_plan').select('id').limit(1);
  if (error && !noTable(error)) check({ error }, "Couldn't open your meal plan. Please try again.");
  if (error) { planPlace = { uid, device: true }; return true; }
  const waiting = localPlan(uid);
  if (waiting.length) {
    const mine = new Set((await allRows(() => sb.from('recipes').select('id').order('id'))).map((r) => r.id));
    const rows = waiting.filter((e) => !e.recipe_id || mine.has(e.recipe_id)).map(({ id, ...e }) => e);
    if (rows.length) check(await sb.from('meal_plan').insert(rows));
    localStorage.removeItem(planKey(uid));
  }
  planPlace = { uid, device: false };
  return false;
}

async function planEntries(uid, from, to) {
  if (!isDay(from) || !isDay(to)) throw bad('Please choose a week.');
  const device = await planOnDevice(uid);
  const [rows, [recipes]] = await Promise.all([
    device ? localPlan(uid).filter((e) => e.planned_on >= from && e.planned_on <= to)
      : sb.from('meal_plan').select('id, planned_on, recipe_id, note, factor').gte('planned_on', from).lte('planned_on', to).order('id').then(check),
    recipeRows(),
  ]);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const picture = (r) => r.image || r.scans?.[0] || null;
  await signPaths(rows.map((e) => byId.get(e.recipe_id)).filter(Boolean).map(picture));
  return {
    device,
    entries: rows.filter((e) => !e.recipe_id || byId.has(e.recipe_id)).map((e) => {
      const r = byId.get(e.recipe_id);
      return { ...e, factor: Number(e.factor) || 1, recipe: r ? { id: r.id, title: r.title, image: displayUrl(picture(r)), ingredients: r.ingredients || [] } : null };
    }),
  };
}

// ---------- shopping ----------
async function shoppingItems() {
  const rows = check(await sb.from('shopping_items').select('id, text, checked, recipe_id, recipes(title)').order('checked').order('id'));
  return rows.map((i) => ({ id: i.id, text: i.text, checked: i.checked, recipe_id: i.recipe_id, recipe_title: i.recipes?.title ?? null }));
}

// ---------- photo reading (runs in the browser) ----------
let reader = null; // { worker, jobs }
let nextJob = 1;
function startReader() {
  if (reader) return reader;
  const worker = new Worker(new URL('./ocr-worker.js', import.meta.url), { type: 'module' });
  const jobs = new Map();
  const me = { worker, jobs };
  const fail = (message) => {
    if (reader === me) reader = null;
    worker.terminate();
    for (const j of jobs.values()) j.reject(new Error(message));
    jobs.clear();
  };
  // Older browsers can't start it at all; don't wait forever to find out.
  const timer = setTimeout(() => fail('The photo reader did not start.'), 45000);
  worker.onerror = (e) => { clearTimeout(timer); fail(e.message || 'The photo reader stopped.'); };
  worker.onmessage = ({ data: m }) => {
    if (m.hello) { clearTimeout(timer); return; }
    const job = jobs.get(m.id);
    if (!job) return;
    if (m.stage) { job.onStage?.(m.stage, m.progress); return; }
    jobs.delete(m.id);
    if (m.error) job.reject(new Error(m.error)); else job.resolve(m.result);
  };
  reader = me;
  return me;
}

let ocrWorker = null;
/** The older, less accurate reader, for browsers that can't run the main one. */
async function basicOcr(blob, onStage) {
  if (!ocrWorker) {
    const Tesseract = (await import('https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.esm.min.js')).default;
    ocrWorker = await Tesseract.createWorker('eng', 1);
  }
  onStage?.('read');
  const { data } = await ocrWorker.recognize(blob);
  return { text: data.text || '', confidence: data.confidence ?? 0 };
}

async function ocr(blob, onStage) {
  try {
    const { worker, jobs } = startReader();
    const id = nextJob++;
    const r = await new Promise((resolve, reject) => {
      jobs.set(id, { resolve, reject, onStage });
      worker.postMessage({ id, blob });
    });
    return { results: r.results, text: layoutText(r.results), confidence: r.confidence * 100 };
  } catch (e) {
    console.warn('Using the basic photo reader:', e);
    return basicOcr(blob, onStage);
  }
}

/** Read several photos. onProgress gets a short message to show. */
async function readPhotos(files, onProgress) {
  const texts = [];
  const pages = [];
  let conf = 0;
  for (const [i, f] of files.entries()) {
    const page = files.length > 1 ? ` (photo ${i + 1} of ${files.length})` : '';
    const r = await ocr(f, (stage, p) => onProgress?.(stage === 'download'
      ? `Getting the photo reader ready, first time only… ${Math.round(p * 100)}%`
      : `Reading the text${page}…`));
    texts.push(r.text);
    if (r.results) pages.push(r.results);
    conf += r.confidence;
  }
  // `pages` (text with positions) is only there when the main reader read every photo.
  return { text: texts.join('\n\n').trim(), pages: pages.length === files.length ? pages : null, confidence: files.length ? conf / files.length : 0 };
}

/** The words on each picture, one result per picture (for scanned PDF pages). */
export async function readPages(files, onProgress) {
  const out = [];
  for (const f of files) {
    const { text, pages } = await readPhotos([f], onProgress);
    out.push({ text, boxes: pages?.[0] || null });
  }
  return out;
}

/** Photos are read at full size, but a smaller copy ("scans") is what gets saved. */
async function photosFrom(form) {
  const files = form ? form.getAll('images') : [];
  if (!files.length) throw bad('Please choose at least one photo.');
  if (files.length > 8) throw bad('Too many photos at once (8 max).');
  for (const f of files) if (!(await sniff(f))) throw bad('One of those files is not a supported image (use JPG, PNG, WebP or GIF).');
  const small = form.getAll('scans');
  return { files, keep: small.length ? small : files };
}

// ---------- backup ----------
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/** Everything needed for the Excel export, with photos as Blobs. */
export async function exportForSpreadsheet(onProgress) {
  await requireUid();
  const rows = await allRows(() => sb.from('recipes')
    .select('*, recipe_categories(categories(name)), cook_logs(cooked_on, rating, note)')
    .order('title').order('id'));
  const blob = async (p) => {
    if (!isStoragePath(p)) return null;
    const { data } = await sb.storage.from(BUCKET).download(p);
    return data || null;
  };
  const out = [];
  for (const [i, r] of rows.entries()) {
    onProgress?.(i, rows.length);
    out.push({
      ...r,
      categories: (r.recipe_categories || []).map((x) => x.categories?.name).filter(Boolean).sort((a, b) => a.localeCompare(b)),
      cooks: (r.cook_logs || []).sort((a, b) => b.cooked_on.localeCompare(a.cooked_on)),
      imageBlob: await blob(r.image),
      imageUrl: /^https?:/.test(r.image || '') ? r.image : null,
      scanBlobs: (await Promise.all((r.scans || []).map(blob))).filter(Boolean),
    });
  }
  return out;
}

export async function exportBackup() {
  await requireUid();
  const ids = (await allRows(() => sb.from('recipes').select('id').order('id'))).map((r) => r.id);
  const recipes = [];
  const toData = async (path) => {
    if (!isStoragePath(path)) return path;
    const { data } = await sb.storage.from(BUCKET).download(path);
    return data ? blobToDataUrl(data) : null;
  };
  for (const id of ids) {
    const raw = await rawRecipe(id);
    const full = await hydrate(id);
    recipes.push({
      title: raw.title, description: raw.description, image: await toData(raw.image),
      scans: await Promise.all((raw.scans || []).map(toData)),
      source_url: raw.source_url, source_name: raw.source_name, source_type: raw.source_type, servings: raw.servings,
      prep_minutes: raw.prep_minutes, cook_minutes: raw.cook_minutes, total_minutes: raw.total_minutes,
      ingredients: raw.ingredients, instructions: raw.instructions, notes: raw.notes, rating: raw.rating, favorite: raw.favorite,
      original: raw.original, categories: full.categories.map((c) => c.name), created_at: raw.created_at,
      cooks: full.cooks.map((c) => ({ cooked_on: c.cooked_on, rating: c.rating, note: c.note })),
    });
  }
  return {
    app: 'recipe-box', version: 1, exported_at: new Date().toISOString(),
    categories: (await categoriesFor()).map((c) => c.name), recipes,
  };
}

async function importBackup(uid, data) {
  if (!data || data.app !== 'recipe-box' || !Array.isArray(data.recipes)) throw bad("That file isn't a Recipe Box backup.");
  let cats = await categoriesFor();
  const catId = async (name) => {
    const n = str(name, 50);
    if (!n) return null;
    const ex = cats.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (ex) return ex.id;
    const { data: row } = await sb.from('categories').insert({ name: n }).select('id, name').single();
    if (row) cats.push({ ...row, count: 0 });
    return row?.id ?? null;
  };
  for (const name of Array.isArray(data.categories) ? data.categories : []) await catId(name);
  const existing = new Set((await allRows(() => sb.from('recipes').select('title, source_url').order('id'))).map((r) => `${r.title}|${r.source_url || ''}`));
  const fromData = async (v) => {
    if (/^data:image\//.test(String(v || ''))) {
      try { return await uploadBlob(uid, await (await fetch(v)).blob()); } catch { return null; }
    }
    return /^https?:\/\//.test(String(v || '')) ? String(v) : null;
  };
  let count = 0;
  for (const raw of data.recipes.slice(0, 5000)) {
    if (!raw || typeof raw !== 'object') continue;
    const probe = cleanRecipeInput(raw, uid);
    if (existing.has(`${probe.title}|${probe.source_url || ''}`)) continue;
    const scans = [];
    for (const s of Array.isArray(raw.scans) ? raw.scans : []) {
      const p = await fromData(s);
      if (isStoragePath(p)) scans.push(p);
    }
    const d = cleanRecipeInput({ ...raw, scans, source_type: raw.source_type || 'backup' }, uid);
    const image = await fromData(raw.image);
    const original = raw.original && typeof raw.original === 'object' ? raw.original : null;
    const created = !Number.isNaN(Date.parse(raw.created_at)) ? new Date(raw.created_at).toISOString() : null;
    const ids = [];
    for (const n of Array.isArray(raw.categories) ? raw.categories : []) { const id = await catId(n); if (id) ids.push(id); }
    const id = await insertRecipe(uid, d, image, ids, original, created);
    const cooks = (Array.isArray(raw.cooks) ? raw.cooks : []).map((c) => ({
      recipe_id: id,
      cooked_on: /^\d{4}-\d{2}-\d{2}$/.test(String(c?.cooked_on)) ? c.cooked_on : today(),
      rating: intIn(c?.rating, 0, 5, 0),
      note: str(c?.note, 5000),
    }));
    if (cooks.length) check(await sb.from('cook_logs').insert(cooks));
    existing.add(`${d.title}|${d.source_url || ''}`);
    count++;
  }
  return { imported: count };
}

async function invokeImport(body) {
  const { data, error } = await sb.functions.invoke('import-recipe', { body });
  if (error) {
    let message = "Couldn't read that page. Please try again.";
    let status = 502;
    try {
      const res = error.context;
      status = res?.status || status;
      const j = await res?.json();
      if (j?.error) message = j.error;
    } catch { /* keep default */ }
    throw new HttpError(status, message);
  }
  if (data?.draft) data.draft = tidyDraft(data.draft);
  return data;
}

// ---------- router ----------
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, pattern, fn });

on('GET', /^\/api\/config$/, async () => ({ aiEnabled: false, allowSignups: true }));
on('GET', /^\/api\/me$/, async () => ({ user: await loadMe() }));

on('POST', /^\/api\/auth\/register$/, async ({ body }) => {
  const name = str(body?.name, 80);
  const email = str(body?.email, 200).toLowerCase();
  const password = String(body?.password ?? '');
  if (!name) throw bad('Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email address.');
  if (password.length < 8) throw bad('Password must be at least 8 characters.');
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw authMessage(error);
  // With email confirmation on, Supabase hides whether the address is taken.
  if (!data.session) {
    if (data.user && !data.user.identities?.length) throw new HttpError(409, 'An account with that email already exists. Try logging in.');
    throw new HttpError(202, 'Check your email to confirm your account, then log in.');
  }
  return { user: await loadMe() };
});

on('POST', /^\/api\/auth\/login$/, async ({ body }) => {
  const { error } = await sb.auth.signInWithPassword({ email: str(body?.email, 200).toLowerCase(), password: String(body?.password ?? '') });
  if (error) throw authMessage(error);
  return { user: await loadMe() };
});

on('POST', /^\/api\/auth\/logout$/, async () => {
  await sb.auth.signOut({ scope: 'local' });
  currentUser = null;
  signed.clear();
  return { ok: true };
});

on('POST', /^\/api\/auth\/forgot$/, async ({ body }) => {
  const email = str(body?.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email address.');
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: siteBase() });
  if (error) throw authMessage(error);
  return { ok: true };
});

on('POST', /^\/api\/auth\/reset$/, async ({ body }) => {
  const password = String(body?.password ?? '');
  if (password.length < 8) throw bad('Password must be at least 8 characters.');
  await requireUid();
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw authMessage(error);
  return { user: await loadMe() };
});

on('PUT', /^\/api\/me$/, async ({ body }) => {
  const uid = await requireUid();
  const name = str(body?.name, 80);
  if (!name) throw bad('Please enter your name.');
  check(await sb.from('profiles').update({ name }).eq('id', uid));
  return { user: await loadMe() };
});

on('PUT', /^\/api\/me\/password$/, async ({ body }) => {
  await requireUid();
  const next = String(body?.password ?? '');
  const { error: wrong } = await sb.auth.signInWithPassword({ email: currentUser?.email || (await loadMe()).email, password: String(body?.current ?? '') });
  if (wrong) throw bad('Your current password is incorrect.');
  if (next.length < 8) throw bad('New password must be at least 8 characters.');
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) throw authMessage(error);
  await sb.auth.signOut({ scope: 'others' });
  return { ok: true };
});

on('DELETE', /^\/api\/me$/, async ({ body }) => {
  const me = await loadMe();
  if (!me) throw new HttpError(401, 'Please log in.');
  const { error: wrong } = await sb.auth.signInWithPassword({ email: me.email, password: String(body?.password ?? '') });
  if (wrong) throw bad('Password is incorrect.');
  const { error } = await sb.functions.invoke('delete-account', { body: {} });
  if (error) throw new HttpError(500, "Couldn't delete the account. Please try again.");
  await sb.auth.signOut({ scope: 'local' });
  currentUser = null;
  return { ok: true };
});

on('POST', /^\/api\/uploads$/, async ({ form }) => {
  const uid = await requireUid();
  const file = form?.get('image');
  if (!file) throw bad('No image was uploaded.');
  const path = await uploadBlob(uid, file);
  await signPaths([path]);
  return { path: displayUrl(path) };
});

// categories
on('GET', /^\/api\/categories$/, async () => { await requireUid(); return { categories: await categoriesFor() }; });
on('POST', /^\/api\/categories$/, async ({ body }) => {
  await requireUid();
  const name = str(body?.name, 50);
  if (!name) throw bad('Please enter a category name.');
  const existing = (await categoriesFor()).find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (existing) return { category: existing };
  const row = check(await sb.from('categories').insert({ name }).select('id, name').single());
  return { category: { ...row, count: 0 } };
});
on('PUT', /^\/api\/categories\/(\d+)$/, async ({ m, body }) => {
  await requireUid();
  const name = str(body?.name, 50);
  if (!name) throw bad('Please enter a category name.');
  const cats = await categoriesFor();
  if (cats.some((c) => c.name.toLowerCase() === name.toLowerCase() && c.id !== Number(m[1]))) throw new HttpError(409, 'You already have a category with that name.');
  const rows = check(await sb.from('categories').update({ name }).eq('id', m[1]).select('id'));
  if (!rows.length) throw notFound('Category');
  return { ok: true };
});
on('DELETE', /^\/api\/categories\/(\d+)$/, async ({ m }) => {
  await requireUid();
  const rows = check(await sb.from('categories').delete().eq('id', m[1]).select('id'));
  if (!rows.length) throw notFound('Category');
  return { ok: true };
});

// recipes
on('GET', /^\/api\/recipes$/, async ({ query }) => { await requireUid(); return listRecipes(query); });
// Is this recipe already saved? Same web page, or the same name.
on('GET', /^\/api\/recipes\/match$/, async ({ query }) => {
  await requireUid();
  const page = (u) => String(u || '').toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  const url = page(query.get('url'));
  const title = plain(str(query.get('title'), 200));
  const rows = await allRows(() => sb.from('recipes').select('id, title, source_url').order('id'));
  const found = (url && rows.find((r) => page(r.source_url) === url)) || (title && rows.find((r) => plain(r.title) === title));
  return { match: found ? { id: found.id, title: found.title } : null };
});
// Change the categories of many recipes at once. mode: add, replace or remove.
// Answers with what they had before, which can be sent back as `undo`.
on('POST', /^\/api\/recipes\/categories$/, async ({ body }) => {
  await requireUid();
  const nums = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger))];
  if (Array.isArray(body?.undo)) {
    await setManyCategories(new Map(body.undo.map((r) => [Number(r.id), nums(r.category_ids)])));
    return { ok: true };
  }
  const picked = nums(body?.category_ids);
  const chosen = new Set(nums(body?.recipe_ids));
  if (!chosen.size) throw bad('Please choose at least one recipe.');
  if (!picked.length && body?.mode !== 'replace') throw bad('Please choose at least one category.');
  const [rows] = await recipeRows();
  const wanted = new Map(rows.filter((r) => chosen.has(r.id)).map((r) => {
    const now = (r.recipe_categories || []).map((x) => x.category_id);
    if (body.mode === 'replace') return [r.id, picked];
    return [r.id, body.mode === 'remove' ? now.filter((c) => !picked.includes(c)) : [...new Set([...now, ...picked])]];
  }));
  const before = await setManyCategories(wanted);
  return { changed: wanted.size, before: [...before].map(([id, category_ids]) => ({ id, category_ids })) };
});
on('GET', /^\/api\/recipes\/(\w+)$/, async ({ m }) => { await requireUid(); await rawRecipe(m[1]); return { recipe: await hydrate(m[1]) }; });
on('POST', /^\/api\/recipes$/, async ({ body }) => {
  const uid = await requireUid();
  const d = cleanRecipeInput(body || {}, uid);
  const image = await resolveImage(uid, body?.image);
  const id = await insertRecipe(uid, d, image, body?.category_ids);
  return { recipe: await hydrate(id) };
});
on('PUT', /^\/api\/recipes\/(\d+)$/, async ({ m, body }) => {
  const uid = await requireUid();
  const existing = await rawRecipe(m[1]);
  const d = cleanRecipeInput({ ...existing, ...body }, uid);
  delete d.source_type;
  const image = body && 'image' in body ? await resolveImage(uid, body.image) : existing.image;
  check(await sb.from('recipes').update({ ...d, image, updated_at: new Date().toISOString() }).eq('id', existing.id));
  if (body && 'category_ids' in body) await setCategories(existing.id, body.category_ids);
  // Remove photos that aren't used anymore. The picture can be one of the scanned photos.
  const used = new Set([image, ...d.scans]);
  removePhotos(uid, [existing.image, ...(existing.scans || [])].filter((p) => p && !used.has(p)));
  return { recipe: await hydrate(existing.id) };
});
on('PATCH', /^\/api\/recipes\/(\d+)$/, async ({ m, body }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  const b = body || {};
  const patch = {};
  if ('rating' in b) patch.rating = intIn(b.rating, 0, 5, 0);
  if ('favorite' in b) patch.favorite = Boolean(b.favorite);
  if ('notes' in b) { patch.notes = str(b.notes, 20000); patch.updated_at = new Date().toISOString(); }
  if (Object.keys(patch).length) check(await sb.from('recipes').update(patch).eq('id', r.id));
  if ('category_ids' in b) await setCategories(r.id, b.category_ids);
  return { recipe: await hydrate(r.id) };
});
on('DELETE', /^\/api\/recipes\/(\d+)$/, async ({ m }) => {
  const uid = await requireUid();
  const r = await rawRecipe(m[1]);
  check(await sb.from('recipes').delete().eq('id', r.id));
  removePhotos(uid, [r.image, ...(r.scans || [])]);
  return { ok: true };
});
// The recipe as it is now becomes the original (for example after fixing a bad scan).
on('POST', /^\/api\/recipes\/(\d+)\/set-original$/, async ({ m }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  check(await sb.from('recipes').update({ original: snapshot(r) }).eq('id', r.id));
  return { recipe: await hydrate(r.id) };
});
on('POST', /^\/api\/recipes\/(\d+)\/restore-original$/, async ({ m }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  if (!r.original) throw bad('There is no original version saved for this recipe.');
  const o = r.original;
  const patch = { updated_at: new Date().toISOString() };
  for (const f of CONTENT_FIELDS) patch[f] = o[f] ?? (f === 'ingredients' || f === 'instructions' ? [] : f.endsWith('minutes') ? null : '');
  if (!patch.title) patch.title = r.title;
  check(await sb.from('recipes').update(patch).eq('id', r.id));
  return { recipe: await hydrate(r.id) };
});
on('POST', /^\/api\/recipes\/(\d+)\/duplicate$/, async ({ m }) => {
  const uid = await requireUid();
  const r = await rawRecipe(m[1]);
  const full = await hydrate(r.id);
  let image = null;
  if (isStoragePath(r.image)) {
    const to = `${uid}/${crypto.randomUUID()}.${r.image.split('.').pop()}`;
    const { error } = await sb.storage.from(BUCKET).copy(r.image, to);
    if (!error) image = to;
  } else if (/^https?:/.test(r.image || '')) image = r.image;
  const copy = cleanRecipeInput({ ...r, title: `${r.title} (my version)`, rating: 0, favorite: false, scans: [] }, uid);
  const id = await insertRecipe(uid, copy, image, full.categories.map((c) => c.id));
  return { recipe: await hydrate(id) };
});

// sharing with a private link
const shareUrl = (token) => `${siteBase()}#/s/${token}`;
const isToken = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const shareInfo = (row) => (row ? { token: row.token, include_notes: row.include_notes, url: shareUrl(row.token) } : null);

on('GET', /^\/api\/recipes\/(\d+)\/share$/, async ({ m }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  const row = check(await sb.from('recipe_shares').select('token, include_notes').eq('recipe_id', r.id).maybeSingle());
  return { share: shareInfo(row) };
});
on('POST', /^\/api\/recipes\/(\d+)\/share$/, async ({ m, body }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  const include_notes = Boolean(body?.include_notes);
  const row = check(await sb.from('recipe_shares')
    .upsert({ recipe_id: r.id, include_notes }, { onConflict: 'recipe_id' })
    .select('token, include_notes').single());
  return { share: shareInfo(row) };
});
on('DELETE', /^\/api\/recipes\/(\d+)\/share$/, async ({ m }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  check(await sb.from('recipe_shares').delete().eq('recipe_id', r.id));
  return { share: null };
});

const LINK_GONE = 'This share link no longer works. The person may have stopped sharing the recipe, or the link was copied incompletely.';
async function sharedRecipe(token) {
  // 410 "gone" so the page shows this message instead of the generic not-found text.
  if (!isToken(token)) throw new HttpError(410, LINK_GONE);
  const data = check(await sb.rpc('get_shared_recipe', { share_token: token }));
  if (!data) throw new HttpError(410, LINK_GONE);
  return data;
}
// Works signed in or not.
on('GET', /^\/api\/shared\/([\w-]+)$/, async ({ m }) => {
  const s = await sharedRecipe(m[1]);
  if (isStoragePath(s.image)) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrl(s.image, SIGN_SECONDS);
    s.image = data?.signedUrl || null;
  }
  return { recipe: s };
});
/** Save a copy of someone else's recipe (from a share link or a friend) into my box. */
async function copyIntoMyBox(uid, s) {
  let image = null;
  if (isStoragePath(s.image)) {
    // Copy the picture into the new owner's own photos.
    const { data: blob } = await sb.storage.from(BUCKET).download(s.image);
    if (blob) { try { image = await uploadBlob(uid, blob); } catch { /* save without picture */ } }
  } else if (/^https?:/.test(s.image || '')) image = s.image;
  const d = cleanRecipeInput({
    ...s,
    source_type: 'share',
    source_name: s.source_name || `${s.shared_by}'s recipe box`,
    rating: 0,
    favorite: false,
    scans: [],
  }, uid);
  if (s.notes) d.notes = `Notes from ${s.shared_by}:\n${s.notes}`;
  const id = await insertRecipe(uid, d, image, []);
  return { recipe: await hydrate(id) };
}
on('POST', /^\/api\/shared\/([\w-]+)\/save$/, async ({ m }) => {
  const uid = await requireUid();
  return copyIntoMyBox(uid, await sharedRecipe(m[1]));
});

// family & friends
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const notFriends = () => new HttpError(403, "You can only see someone's recipes after you've both added each other.");

on('GET', /^\/api\/friends$/, async () => {
  await requireUid();
  return check(await sb.rpc('friend_overview'));
});
on('POST', /^\/api\/friends$/, async ({ body }) => {
  const uid = await requireUid();
  const emailAddr = str(body?.email, 254).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr)) throw bad('Please enter a valid email address.');
  const { data: { user } } = await sb.auth.getUser();
  if (user?.email?.toLowerCase() === emailAddr) throw bad("That's your own email address.");
  const { error } = await sb.from('friend_adds').insert({ user_id: uid, email: emailAddr });
  if (error && error.code !== '23505') check({ error });
  return check(await sb.rpc('friend_overview'));
});
on('DELETE', /^\/api\/friends$/, async ({ query }) => {
  await requireUid();
  check(await sb.from('friend_adds').delete().eq('email', str(query.get('email'), 254).toLowerCase()));
  return check(await sb.rpc('friend_overview'));
});
on('GET', /^\/api\/friends\/([\w-]+)\/recipes$/, async ({ m }) => {
  await requireUid();
  if (!isUuid(m[1])) throw notFriends();
  const data = check(await sb.rpc('friend_recipes', { friend: m[1] }));
  if (!data) throw notFriends();
  await signPaths(data.recipes.map((r) => r.image));
  data.recipes = data.recipes.map((r) => ({ ...r, image: displayUrl(r.image) }));
  return data;
});
async function friendRecipe(friend, id) {
  if (!isUuid(friend) || !/^\d+$/.test(id)) throw notFriends();
  const r = check(await sb.rpc('friend_recipe', { friend, recipe: Number(id) }));
  if (!r) throw notFriends();
  return r;
}
on('GET', /^\/api\/friends\/([\w-]+)\/recipes\/(\d+)$/, async ({ m }) => {
  await requireUid();
  const r = await friendRecipe(m[1], m[2]);
  await signPaths([r.image]);
  return { recipe: { ...r, image: displayUrl(r.image) } };
});
on('POST', /^\/api\/friends\/([\w-]+)\/recipes\/(\d+)\/save$/, async ({ m }) => {
  const uid = await requireUid();
  return copyIntoMyBox(uid, await friendRecipe(m[1], m[2]));
});

// cook journal
on('POST', /^\/api\/recipes\/(\d+)\/cooks$/, async ({ m, body }) => {
  await requireUid();
  const r = await rawRecipe(m[1]);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(body?.cooked_on)) ? str(body.cooked_on) : today();
  check(await sb.from('cook_logs').insert({ recipe_id: r.id, cooked_on: date, rating: intIn(body?.rating, 0, 5, 0), note: str(body?.note, 5000) }));
  return { recipe: await hydrate(r.id) };
});
on('DELETE', /^\/api\/cooks\/(\d+)$/, async ({ m }) => {
  await requireUid();
  const rows = check(await sb.from('cook_logs').delete().eq('id', m[1]).select('recipe_id'));
  if (!rows.length) throw notFound('Entry');
  return { recipe: await hydrate(rows[0].recipe_id) };
});

// shopping list
on('GET', /^\/api\/shopping$/, async () => { await requireUid(); return { items: await shoppingItems() }; });
on('POST', /^\/api\/shopping$/, async ({ body }) => {
  await requireUid();
  // Items from several recipes at once (a week of the meal plan).
  if (Array.isArray(body?.entries)) {
    const rows = body.entries.map((e) => ({ text: str(e?.text, 500), recipe_id: Number(e?.recipe_id) || null })).filter((e) => e.text).slice(0, 1000);
    if (!rows.length) throw bad('Nothing to add.');
    check(await sb.from('shopping_items').insert(rows));
    return { items: await shoppingItems() };
  }
  const items = strList(body?.items, 300, 500);
  if (!items.length) throw bad('Nothing to add.');
  let recipeId = null;
  if (body?.recipe_id) recipeId = (await rawRecipe(body.recipe_id)).id;
  check(await sb.from('shopping_items').insert(items.map((text) => ({ text, recipe_id: recipeId }))));
  return { items: await shoppingItems() };
});
// Tick or remove several at once (the same ingredient from different recipes).
on('PATCH', /^\/api\/shopping$/, async ({ body }) => {
  await requireUid();
  const ids = (body?.ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
  if (ids.length) check(await sb.from('shopping_items').update({ checked: Boolean(body.checked) }).in('id', ids));
  return { ok: true };
});
on('PATCH', /^\/api\/shopping\/(\d+)$/, async ({ m, body }) => {
  await requireUid();
  const patch = {};
  if ('checked' in (body || {})) patch.checked = Boolean(body.checked);
  if (str(body?.text, 500)) patch.text = str(body.text, 500);
  const rows = check(await sb.from('shopping_items').update(patch).eq('id', m[1]).select('id'));
  if (!rows.length) throw notFound('Item');
  return { items: await shoppingItems() };
});
on('DELETE', /^\/api\/shopping\/(\d+)$/, async ({ m }) => {
  await requireUid();
  check(await sb.from('shopping_items').delete().eq('id', m[1]));
  return { items: await shoppingItems() };
});
on('DELETE', /^\/api\/shopping$/, async ({ query }) => {
  const uid = await requireUid();
  let q = sb.from('shopping_items').delete().eq('user_id', uid);
  const ids = query.get('ids');
  if (ids != null) q = q.in('id', ids.split(',').map(Number).filter(Number.isInteger));
  if (query.get('checked') === '1') q = q.eq('checked', true);
  check(await q);
  return { items: await shoppingItems() };
});

// meal plan
on('GET', /^\/api\/plan$/, async ({ query }) => planEntries(await requireUid(), query.get('from'), query.get('to')));
on('POST', /^\/api\/plan$/, async ({ body }) => {
  const uid = await requireUid();
  const row = { planned_on: body?.planned_on, recipe_id: Number(body?.recipe_id) || null, note: str(body?.note, 200), factor: planFactor(body?.factor) };
  if (!isDay(row.planned_on)) throw bad('Please choose a day.');
  if (!row.recipe_id && !row.note) throw bad('Please choose a recipe or type what you are having.');
  if (row.recipe_id) row.recipe_id = (await rawRecipe(row.recipe_id)).id;
  if (await planOnDevice(uid)) {
    const rows = localPlan(uid);
    saveLocalPlan(uid, [...rows, { ...row, id: Math.max(0, ...rows.map((e) => e.id)) + 1 }]);
  } else check(await sb.from('meal_plan').insert(row));
  return { ok: true };
});
on('PATCH', /^\/api\/plan\/(\d+)$/, async ({ m, body }) => {
  const uid = await requireUid();
  const patch = {};
  if ('planned_on' in body) { if (!isDay(body.planned_on)) throw bad('Please choose a day.'); patch.planned_on = body.planned_on; }
  if ('factor' in body) patch.factor = planFactor(body.factor);
  if (await planOnDevice(uid)) saveLocalPlan(uid, localPlan(uid).map((e) => (e.id === Number(m[1]) ? { ...e, ...patch } : e)));
  else if (!check(await sb.from('meal_plan').update(patch).eq('id', m[1]).select('id')).length) throw notFound('Meal');
  return { ok: true };
});
on('DELETE', /^\/api\/plan\/(\d+)$/, async ({ m }) => {
  const uid = await requireUid();
  if (await planOnDevice(uid)) saveLocalPlan(uid, localPlan(uid).filter((e) => e.id !== Number(m[1])));
  else check(await sb.from('meal_plan').delete().eq('id', m[1]));
  return { ok: true };
});

// importing
on('POST', /^\/api\/import\/url$/, async ({ body }) => {
  await requireUid();
  if (!str(body?.url)) throw bad('Please paste a link to a recipe.');
  return invokeImport({ url: str(body.url, 3000) });
});
on('POST', /^\/api\/import\/html$/, async ({ body }) => {
  await requireUid();
  return invokeImport({ url: str(body?.url, 3000), html: String(body?.html ?? '') });
});
on('POST', /^\/api\/import\/text$/, async ({ body }) => {
  await requireUid();
  const text = str(body?.text, 100000);
  if (!text) throw bad('Please paste the recipe text.');
  return { draft: { ...parseRecipeText(text, { title: str(body?.title, 200) }), source_url: str(body?.source_url, 2000) || null, source_type: 'text', method: 'text' } };
});
// A photo of just the ingredients or just the instructions.
on('POST', /^\/api\/import\/section$/, async ({ form, onProgress }) => {
  const uid = await requireUid();
  const { files, keep } = await photosFrom(form);
  const { text, pages } = await readPhotos(files, onProgress);
  const section = form.get('section') === 'instructions' ? 'instructions' : 'ingredients';
  const lines = pages ? sectionFromPhotos(pages, section) : parseSection(text, section);
  if (!lines.length) throw bad("We couldn't read any text in that photo. Try again closer up, in good light.");
  const scans = [];
  for (const f of keep) scans.push(await uploadBlob(uid, f));
  await signPaths(scans);
  return { lines, scans: scans.map(displayUrl) };
});
on('POST', /^\/api\/import\/photos$/, async ({ form, onProgress }) => {
  const uid = await requireUid();
  const { files, keep } = await photosFrom(form);
  const scans = [];
  for (const f of keep) scans.push(await uploadBlob(uid, f));
  const { text: ocrText, pages, confidence: avg } = await readPhotos(files, onProgress);
  const recipes = pages ? recipesFromPhotos(pages) : [parseRecipeText(ocrText, { ocr: true })];
  let warning;
  if (!ocrText || ocrText.length < 20) {
    warning = "We couldn't read any text in that photo. Handwriting and blurry photos are hard to read. The photo is saved with the recipe, so you can type in the details below.";
  } else if (avg < 85) {
    warning = 'Parts of this photo were hard to read. Please check the recipe below and fix anything that looks wrong.';
  } else {
    warning = 'Please check the recipe below, especially the amounts. Photo reading is good but not perfect.';
  }
  await signPaths(scans);
  return { drafts: recipes.map((r) => ({ ...r, scans: scans.map(displayUrl), source_type: 'photo', method: 'ocr' })), ocr_text: ocrText, warning };
});
on('POST', /^\/api\/import\/backup$/, async ({ body }) => importBackup(await requireUid(), body));

/** Entry point used by the screens. */
export async function backend(path, { method = 'GET', body, form, onProgress } = {}) {
  const url = new URL(path, 'https://app.local');
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = url.pathname.match(r.pattern);
    if (!m) continue;
    // Forget the saved list before and after a change, so it never shows old recipes.
    const changes = method !== 'GET' && !/^\/api\/(?:plan|shopping)/.test(url.pathname);
    if (changes) listCache = null;
    try { return await r.fn({ m, body, form, query: url.searchParams, onProgress }); } finally { if (changes) listCache = null; }
  }
  throw new HttpError(404, 'Not found.');
}

export { DEFAULT_CATEGORIES };
