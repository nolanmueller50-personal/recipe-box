import express from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, tx, DEFAULT_CATEGORIES } from './db.js';
import { ImageStore, sniffImage, mimeForExt } from './images.js';
import { safeFetch, FetchError } from './import/fetch.js';
import { extractRecipeFromHtml, pageText } from './import/html.js';
import { parseRecipeText } from './import/text.js';
import { ocrImage, setOcrCacheDir } from './import/ocr.js';
import { aiEnabled, aiReadImages, aiReadPageText, aiReadText } from './import/ai.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');
const SESSION_DAYS = 60;
const COOKIE = 'rb_session';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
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
function hashToken(t) {
  return crypto.createHash('sha256').update(t).digest('hex');
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const CONTENT_FIELDS = ['title', 'description', 'servings', 'prep_minutes', 'cook_minutes', 'total_minutes', 'ingredients', 'instructions'];

export function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.resolve('data');
  const db = options.db || openDb(path.join(dataDir, 'recipes.db'));
  const images = new ImageStore(path.join(dataDir, 'uploads'));
  setOcrCacheDir(path.join(dataDir, 'ocr-cache'));
  const allowPrivateUrls = options.allowPrivateUrls ?? false;
  const secureCookies = options.secureCookies ?? (process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production');
  const allowSignups = () => options.allowSignups ?? (process.env.ALLOW_SIGNUPS !== 'false');
  const bcryptRounds = options.bcryptRounds ?? 11;
  const maxAttempts = options.maxAttempts ?? 10;

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : process.env.TRUST_PROXY);

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    next();
  });
  app.use(express.json({ limit: '60mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 10 },
  });

  // ---------- sessions ----------
  const q = {
    userById: db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    session: db.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')"),
    insertSession: db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))"),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
  };

  function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    q.insertSession.run(hashToken(token), userId, `+${SESSION_DAYS} days`);
    res.cookie(COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: SESSION_DAYS * 86400 * 1000, path: '/',
    });
  }

  app.use((req, res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const s = q.session.get(hashToken(token));
      if (s) {
        req.user = q.userById.get(s.user_id);
        req.sessionHash = hashToken(token);
      }
    }
    next();
  });

  // Simple CSRF defence: state-changing API calls must come from our own JS.
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('X-Requested-With') !== 'fetch') {
      return res.status(403).json({ error: 'Request blocked.' });
    }
    next();
  });

  const requireUser = (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please log in.' });
    next();
  };

  // ---------- login rate limit ----------
  const attempts = new Map();
  function checkRate(key) {
    const now = Date.now();
    const a = attempts.get(key);
    if (!a || a.reset < now) {
      attempts.set(key, { count: 1, reset: now + 15 * 60 * 1000 });
      return;
    }
    a.count++;
    if (a.count > maxAttempts) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  }

  // ---------- auth ----------
  app.get('/api/config', (req, res) => {
    res.json({ aiEnabled: aiEnabled(), allowSignups: allowSignups() });
  });

  app.post('/api/auth/register', async (req, res) => {
    if (!allowSignups()) throw new HttpError(403, 'New sign-ups are turned off for this site.');
    checkRate('reg:' + req.ip);
    const name = str(req.body?.name, 80);
    const email = str(req.body?.email, 200).toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!name) throw bad('Please enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email address.');
    if (password.length < 8) throw bad('Password must be at least 8 characters.');
    if (password.length > 200) throw bad('Password is too long.');
    if (q.userByEmail.get(email)) throw new HttpError(409, 'An account with that email already exists. Try logging in.');
    const hash = await bcrypt.hash(password, bcryptRounds);
    const userId = tx(db, () => {
      const r = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run(email, name, hash);
      const ins = db.prepare('INSERT INTO categories (user_id, name) VALUES (?, ?)');
      for (const c of DEFAULT_CATEGORIES) ins.run(r.lastInsertRowid, c);
      return Number(r.lastInsertRowid);
    });
    startSession(res, userId);
    res.status(201).json({ user: q.userById.get(userId) });
  });

  app.post('/api/auth/login', async (req, res) => {
    const email = str(req.body?.email, 200).toLowerCase();
    const password = String(req.body?.password ?? '');
    checkRate('login:' + req.ip + ':' + email);
    const user = q.userByEmail.get(email);
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) throw new HttpError(401, 'Email or password is incorrect.');
    attempts.delete('login:' + req.ip + ':' + email);
    q.purgeSessions.run();
    startSession(res, user.id);
    res.json({ user: q.userById.get(user.id) });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (req.sessionHash) q.deleteSession.run(req.sessionHash);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    res.json({ user: req.user || null });
  });

  app.put('/api/me', requireUser, (req, res) => {
    const name = str(req.body?.name, 80);
    if (!name) throw bad('Please enter your name.');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
    res.json({ user: q.userById.get(req.user.id) });
  });

  app.put('/api/me/password', requireUser, async (req, res) => {
    const current = String(req.body?.current ?? '');
    const next = String(req.body?.password ?? '');
    const user = q.userByEmail.get(req.user.email);
    if (!(await bcrypt.compare(current, user.password_hash))) throw bad('Your current password is incorrect.');
    if (next.length < 8) throw bad('New password must be at least 8 characters.');
    const hash = await bcrypt.hash(next, bcryptRounds);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    // Sign out every other device.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, req.sessionHash);
    res.json({ ok: true });
  });

  app.delete('/api/me', requireUser, async (req, res) => {
    const user = q.userByEmail.get(req.user.email);
    if (!(await bcrypt.compare(String(req.body?.password ?? ''), user.password_hash))) throw bad('Password is incorrect.');
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    images.removeUser(user.id);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // ---------- images ----------
  app.get('/images/:uid/:file', (req, res) => {
    if (!req.user) return res.status(401).end();
    const p = `/images/${req.params.uid}/${req.params.file}`;
    const buf = images.read(req.user.id, p);
    if (!buf) return res.status(404).end();
    res.set('Content-Type', mimeForExt(path.extname(p).slice(1)));
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(buf);
  });

  app.post('/api/uploads', requireUser, upload.single('image'), (req, res) => {
    if (!req.file) throw bad('No image was uploaded.');
    res.status(201).json({ path: images.save(req.user.id, req.file.buffer) });
  });

  // ---------- categories ----------
  const categoriesFor = (userId) => db.prepare(`
    SELECT c.id, c.name, COUNT(rc.recipe_id) AS count
    FROM categories c LEFT JOIN recipe_categories rc ON rc.category_id = c.id
    WHERE c.user_id = ? GROUP BY c.id ORDER BY c.name COLLATE NOCASE`).all(userId);

  app.get('/api/categories', requireUser, (req, res) => {
    res.json({ categories: categoriesFor(req.user.id) });
  });

  app.post('/api/categories', requireUser, (req, res) => {
    const name = str(req.body?.name, 50);
    if (!name) throw bad('Please enter a category name.');
    const existing = db.prepare('SELECT id, name FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE').get(req.user.id, name);
    if (existing) return res.json({ category: existing });
    const r = db.prepare('INSERT INTO categories (user_id, name) VALUES (?, ?)').run(req.user.id, name);
    res.status(201).json({ category: { id: Number(r.lastInsertRowid), name, count: 0 } });
  });

  app.put('/api/categories/:id', requireUser, (req, res) => {
    const name = str(req.body?.name, 50);
    if (!name) throw bad('Please enter a category name.');
    const clash = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(req.user.id, name, req.params.id);
    if (clash) throw new HttpError(409, 'You already have a category with that name.');
    const r = db.prepare('UPDATE categories SET name = ? WHERE id = ? AND user_id = ?').run(name, req.params.id, req.user.id);
    if (!r.changes) throw notFound('Category');
    res.json({ ok: true });
  });

  app.delete('/api/categories/:id', requireUser, (req, res) => {
    const r = db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
    if (!r.changes) throw notFound('Category');
    res.json({ ok: true });
  });

  // ---------- recipes ----------
  function ownRecipe(userId, id) {
    const r = db.prepare('SELECT * FROM recipes WHERE id = ? AND user_id = ?').get(id, userId);
    if (!r) throw notFound();
    return r;
  }

  function hydrate(r) {
    const cats = db.prepare(`SELECT c.id, c.name FROM recipe_categories rc JOIN categories c ON c.id = rc.category_id
      WHERE rc.recipe_id = ? ORDER BY c.name COLLATE NOCASE`).all(r.id);
    const cooks = db.prepare('SELECT id, cooked_on, rating, note, created_at FROM cook_logs WHERE recipe_id = ? ORDER BY cooked_on DESC, id DESC').all(r.id);
    return {
      ...r,
      favorite: Boolean(r.favorite),
      ingredients: JSON.parse(r.ingredients),
      instructions: JSON.parse(r.instructions),
      scans: JSON.parse(r.scans),
      original: r.original ? JSON.parse(r.original) : null,
      categories: cats,
      cooks,
    };
  }

  async function resolveImage(userId, image) {
    const v = str(image, 2000);
    if (!v) return null;
    if (images.isOwnPath(userId, v)) return v;
    if (/^https?:\/\//i.test(v)) {
      return (await images.saveRemote(userId, v, { allowPrivate: allowPrivateUrls })) || v;
    }
    return null;
  }

  function cleanRecipeInput(body, userId) {
    const title = str(body.title, 200);
    const scans = strList(body.scans, 20).filter((p) => images.isOwnPath(userId, p));
    return {
      title: title || 'Untitled recipe',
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
      favorite: body.favorite ? 1 : 0,
      scans,
    };
  }

  function setCategories(userId, recipeId, ids) {
    if (!Array.isArray(ids)) return;
    db.prepare('DELETE FROM recipe_categories WHERE recipe_id = ?').run(recipeId);
    const own = db.prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?');
    const ins = db.prepare('INSERT OR IGNORE INTO recipe_categories (recipe_id, category_id) VALUES (?, ?)');
    for (const id of ids.slice(0, 50)) if (own.get(Number(id), userId)) ins.run(recipeId, Number(id));
  }

  function snapshot(r) {
    const o = {};
    for (const f of CONTENT_FIELDS) o[f] = r[f];
    return JSON.stringify(o);
  }

  function insertRecipe(userId, d, image, categoryIds, original, createdAt) {
    const r = db.prepare(`INSERT INTO recipes (user_id, title, description, image, scans, source_url, source_name, source_type,
      servings, prep_minutes, cook_minutes, total_minutes, ingredients, instructions, notes, rating, favorite, original, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`).run(
      userId, d.title, d.description, image, JSON.stringify(d.scans), d.source_url, d.source_name, d.source_type,
      d.servings, d.prep_minutes, d.cook_minutes, d.total_minutes, JSON.stringify(d.ingredients), JSON.stringify(d.instructions),
      d.notes, d.rating, d.favorite, original ?? snapshot(d), createdAt ?? null, createdAt ?? null);
    const id = Number(r.lastInsertRowid);
    setCategories(userId, id, categoryIds);
    return id;
  }

  app.get('/api/recipes', requireUser, (req, res) => {
    const where = ['r.user_id = ?'];
    const params = [req.user.id];
    const search = str(req.query.q, 200).toLowerCase();
    if (search) {
      for (const word of search.split(/\s+/).filter(Boolean).slice(0, 8)) {
        where.push(`(lower(r.title) LIKE ? ESCAPE '\\' OR lower(r.ingredients) LIKE ? ESCAPE '\\' OR lower(r.description) LIKE ? ESCAPE '\\' OR lower(r.notes) LIKE ? ESCAPE '\\' OR lower(coalesce(r.source_name,'')) LIKE ? ESCAPE '\\')`);
        const like = '%' + word.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        params.push(like, like, like, like, like);
      }
    }
    if (req.query.category === 'none') {
      where.push('NOT EXISTS (SELECT 1 FROM recipe_categories x WHERE x.recipe_id = r.id)');
    } else if (req.query.category) {
      where.push('EXISTS (SELECT 1 FROM recipe_categories x WHERE x.recipe_id = r.id AND x.category_id = ?)');
      params.push(Number(req.query.category));
    }
    if (req.query.favorite === '1') where.push('r.favorite = 1');
    const sorts = {
      newest: 'r.created_at DESC, r.id DESC',
      oldest: 'r.created_at ASC, r.id ASC',
      az: 'r.title COLLATE NOCASE ASC',
      rating: 'r.rating DESC, r.title COLLATE NOCASE',
      cooked: 'last_cooked IS NULL, last_cooked DESC, r.title COLLATE NOCASE',
      updated: 'r.updated_at DESC, r.id DESC',
    };
    const order = sorts[req.query.sort] || sorts.newest;
    const rows = db.prepare(`
      SELECT r.id, r.title, r.image, r.rating, r.favorite, r.total_minutes, r.prep_minutes, r.cook_minutes,
             r.source_name, r.created_at, r.updated_at,
             (SELECT MAX(cooked_on) FROM cook_logs l WHERE l.recipe_id = r.id) AS last_cooked,
             (SELECT COUNT(*) FROM cook_logs l WHERE l.recipe_id = r.id) AS cook_count,
             (SELECT json_group_array(c.name) FROM recipe_categories rc JOIN categories c ON c.id = rc.category_id WHERE rc.recipe_id = r.id) AS category_names
      FROM recipes r WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(...params);
    const total = db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE user_id = ?').get(req.user.id).n;
    res.json({
      total,
      recipes: rows.map((r) => ({ ...r, favorite: Boolean(r.favorite), categories: JSON.parse(r.category_names || '[]'), category_names: undefined })),
    });
  });

  app.get('/api/recipes/:id', requireUser, (req, res) => {
    res.json({ recipe: hydrate(ownRecipe(req.user.id, req.params.id)) });
  });

  app.post('/api/recipes', requireUser, async (req, res) => {
    const d = cleanRecipeInput(req.body || {}, req.user.id);
    const image = await resolveImage(req.user.id, req.body?.image);
    const id = insertRecipe(req.user.id, d, image, req.body?.category_ids);
    res.status(201).json({ recipe: hydrate(ownRecipe(req.user.id, id)) });
  });

  app.put('/api/recipes/:id', requireUser, async (req, res) => {
    const existing = ownRecipe(req.user.id, req.params.id);
    const d = cleanRecipeInput({ ...hydrate(existing), favorite: existing.favorite, ...req.body }, req.user.id);
    const image = req.body && 'image' in req.body ? await resolveImage(req.user.id, req.body.image) : existing.image;
    db.prepare(`UPDATE recipes SET title=?, description=?, image=?, scans=?, source_url=?, source_name=?, servings=?,
      prep_minutes=?, cook_minutes=?, total_minutes=?, ingredients=?, instructions=?, notes=?, rating=?, favorite=?,
      updated_at=datetime('now') WHERE id=? AND user_id=?`).run(
      d.title, d.description, image, JSON.stringify(d.scans), d.source_url, d.source_name, d.servings,
      d.prep_minutes, d.cook_minutes, d.total_minutes, JSON.stringify(d.ingredients), JSON.stringify(d.instructions),
      d.notes, d.rating, d.favorite, existing.id, req.user.id);
    if (req.body && 'category_ids' in req.body) setCategories(req.user.id, existing.id, req.body.category_ids);
    if (existing.image && existing.image !== image) images.remove(req.user.id, existing.image);
    res.json({ recipe: hydrate(ownRecipe(req.user.id, existing.id)) });
  });

  // Quick updates from the recipe page: rating, favorite, notes.
  app.patch('/api/recipes/:id', requireUser, (req, res) => {
    const r = ownRecipe(req.user.id, req.params.id);
    const b = req.body || {};
    if ('rating' in b) db.prepare('UPDATE recipes SET rating = ? WHERE id = ?').run(intIn(b.rating, 0, 5, 0), r.id);
    if ('favorite' in b) db.prepare('UPDATE recipes SET favorite = ? WHERE id = ?').run(b.favorite ? 1 : 0, r.id);
    if ('notes' in b) db.prepare("UPDATE recipes SET notes = ?, updated_at = datetime('now') WHERE id = ?").run(str(b.notes, 20000), r.id);
    if ('category_ids' in b) setCategories(req.user.id, r.id, b.category_ids);
    res.json({ recipe: hydrate(ownRecipe(req.user.id, r.id)) });
  });

  app.delete('/api/recipes/:id', requireUser, (req, res) => {
    const r = ownRecipe(req.user.id, req.params.id);
    db.prepare('DELETE FROM recipes WHERE id = ?').run(r.id);
    if (r.image) images.remove(req.user.id, r.image);
    for (const s of JSON.parse(r.scans)) images.remove(req.user.id, s);
    res.json({ ok: true });
  });

  app.post('/api/recipes/:id/restore-original', requireUser, (req, res) => {
    const r = ownRecipe(req.user.id, req.params.id);
    if (!r.original) throw bad('There is no original version saved for this recipe.');
    const o = JSON.parse(r.original);
    db.prepare(`UPDATE recipes SET title=?, description=?, servings=?, prep_minutes=?, cook_minutes=?, total_minutes=?,
      ingredients=?, instructions=?, updated_at=datetime('now') WHERE id=?`).run(
      o.title, o.description, o.servings, o.prep_minutes, o.cook_minutes, o.total_minutes,
      JSON.stringify(o.ingredients), JSON.stringify(o.instructions), r.id);
    res.json({ recipe: hydrate(ownRecipe(req.user.id, r.id)) });
  });

  app.post('/api/recipes/:id/duplicate', requireUser, (req, res) => {
    const r = hydrate(ownRecipe(req.user.id, req.params.id));
    const copy = { ...r, title: `${r.title} (my version)`, rating: 0, favorite: 0, scans: [] };
    // Copy the photo so deleting one recipe doesn't remove the other's picture.
    let image = null;
    const buf = r.image ? images.read(req.user.id, r.image) : null;
    if (buf) image = images.save(req.user.id, buf);
    else if (r.image && /^https?:/.test(r.image)) image = r.image;
    const id = insertRecipe(req.user.id, cleanRecipeInput(copy, req.user.id), image, r.categories.map((c) => c.id));
    res.status(201).json({ recipe: hydrate(ownRecipe(req.user.id, id)) });
  });

  // ---------- cook log ----------
  app.post('/api/recipes/:id/cooks', requireUser, (req, res) => {
    const r = ownRecipe(req.user.id, req.params.id);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(req.body?.cooked_on)) ? str(req.body.cooked_on) : today();
    const rating = intIn(req.body?.rating, 0, 5, 0);
    db.prepare('INSERT INTO cook_logs (recipe_id, user_id, cooked_on, rating, note) VALUES (?, ?, ?, ?, ?)').run(
      r.id, req.user.id, date, rating, str(req.body?.note, 5000));
    res.status(201).json({ recipe: hydrate(ownRecipe(req.user.id, r.id)) });
  });

  app.delete('/api/cooks/:id', requireUser, (req, res) => {
    const log = db.prepare('SELECT * FROM cook_logs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!log) throw notFound('Entry');
    db.prepare('DELETE FROM cook_logs WHERE id = ?').run(log.id);
    res.json({ recipe: hydrate(ownRecipe(req.user.id, log.recipe_id)) });
  });

  // ---------- shopping list ----------
  const shoppingFor = (userId) => db.prepare(`SELECT s.id, s.text, s.checked, s.recipe_id, r.title AS recipe_title
    FROM shopping_items s LEFT JOIN recipes r ON r.id = s.recipe_id WHERE s.user_id = ? ORDER BY s.checked, s.id`).all(userId)
    .map((i) => ({ ...i, checked: Boolean(i.checked) }));

  app.get('/api/shopping', requireUser, (req, res) => res.json({ items: shoppingFor(req.user.id) }));

  app.post('/api/shopping', requireUser, (req, res) => {
    const items = strList(req.body?.items, 300, 500);
    if (!items.length) throw bad('Nothing to add.');
    let recipeId = null;
    if (req.body?.recipe_id) recipeId = ownRecipe(req.user.id, req.body.recipe_id).id;
    const ins = db.prepare('INSERT INTO shopping_items (user_id, text, recipe_id) VALUES (?, ?, ?)');
    tx(db, () => items.forEach((t) => ins.run(req.user.id, t, recipeId)));
    res.status(201).json({ items: shoppingFor(req.user.id) });
  });

  app.patch('/api/shopping/:id', requireUser, (req, res) => {
    const b = req.body || {};
    const item = db.prepare('SELECT id FROM shopping_items WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!item) throw notFound('Item');
    if ('checked' in b) db.prepare('UPDATE shopping_items SET checked = ? WHERE id = ?').run(b.checked ? 1 : 0, item.id);
    if ('text' in b && str(b.text, 500)) db.prepare('UPDATE shopping_items SET text = ? WHERE id = ?').run(str(b.text, 500), item.id);
    res.json({ items: shoppingFor(req.user.id) });
  });

  app.delete('/api/shopping/:id', requireUser, (req, res) => {
    db.prepare('DELETE FROM shopping_items WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
    res.json({ items: shoppingFor(req.user.id) });
  });

  app.delete('/api/shopping', requireUser, (req, res) => {
    if (req.query.checked === '1') db.prepare('DELETE FROM shopping_items WHERE user_id = ? AND checked = 1').run(req.user.id);
    else db.prepare('DELETE FROM shopping_items WHERE user_id = ?').run(req.user.id);
    res.json({ items: shoppingFor(req.user.id) });
  });

  // ---------- importing ----------
  app.post('/api/import/url', requireUser, async (req, res) => {
    let raw = str(req.body?.url, 3000);
    // People often paste "Check this out! https://..." from a share sheet.
    const found = raw.match(/https?:\/\/[^\s<>"']+/i);
    if (found) raw = found[0];
    else if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw)) raw = 'https://' + raw;
    if (!raw) throw bad('Please paste a link to a recipe.');
    let page;
    try {
      page = await safeFetch(raw, { allowPrivate: allowPrivateUrls });
    } catch (e) {
      if (e instanceof FetchError) throw new HttpError(e.status, e.message);
      throw e;
    }
    if ([401, 402, 403, 429, 503].includes(page.status)) {
      throw new HttpError(502, "That website doesn't let other apps read its pages. Open the recipe in your browser, copy the recipe text, and use \"Paste text\" instead. On a computer you can also use the \"Save to Recipe Box\" bookmark button (see Add recipe \u2192 Even faster ways).");
    }
    if (page.status >= 400) throw new HttpError(502, `That website returned an error (${page.status}). Check the link and try again.`);
    if (!/html|xml|text\/plain/i.test(page.contentType) && sniffImage(page.body)) {
      throw bad('That link is a picture. Use "Choose photos" to scan a picture of a recipe.');
    }
    const html = page.body.toString('utf8');
    let draft = extractRecipeFromHtml(html, page.url);
    draft.method = draft.method || 'none';
    if (!draft.found && aiEnabled()) {
      try {
        const ai = await aiReadPageText(pageText(html), page.url);
        if (ai.found) draft = { ...draft, ...ai, image: draft.image, source_url: draft.source_url, source_name: draft.source_name, found: true, method: 'ai' };
      } catch (e) {
        console.warn('AI page read failed:', e.message);
      }
    }
    if (!draft.found) {
      throw new HttpError(422, "We couldn't find a recipe on that page. If the recipe is there, copy its text and use \"Paste text\" instead.");
    }
    res.json({ draft: { ...draft, source_type: 'url' } });
  });

  // HTML sent from the "Save to Recipe Box" bookmark, read in the user's own browser.
  app.post('/api/import/html', requireUser, async (req, res) => {
    const html = String(req.body?.html ?? '').slice(0, 8 * 1024 * 1024);
    const url = str(req.body?.url, 3000);
    if (!html || !/^https?:\/\//i.test(url)) throw bad('Nothing was received from that page.');
    let draft = extractRecipeFromHtml(html, url);
    draft.method = draft.method || 'none';
    if (!draft.found && aiEnabled()) {
      try {
        const ai = await aiReadPageText(pageText(html), url);
        if (ai.found) draft = { ...draft, ...ai, image: draft.image, source_url: draft.source_url, source_name: draft.source_name, found: true, method: 'ai' };
      } catch (e) {
        console.warn('AI page read failed:', e.message);
      }
    }
    if (!draft.found) throw new HttpError(422, "We couldn't find a recipe on that page. Try copying the recipe text and using \"Paste text\".");
    res.json({ draft: { ...draft, source_type: 'url' } });
  });

  app.post('/api/import/text', requireUser, async (req, res) => {
    const text = str(req.body?.text, 100000);
    if (!text) throw bad('Please paste the recipe text.');
    let draft = parseRecipeText(text);
    let method = 'text';
    const weak = !draft.ingredients.length || !draft.instructions.length;
    if (weak && aiEnabled()) {
      try {
        const ai = await aiReadText(text);
        if (ai.found) { draft = ai; method = 'ai'; }
      } catch (e) {
        console.warn('AI text read failed:', e.message);
      }
    }
    res.json({ draft: { ...draft, source_type: 'text', method } });
  });

  app.post('/api/import/photos', requireUser, upload.array('images', 8), async (req, res) => {
    const files = req.files || [];
    if (!files.length) throw bad('Please choose at least one photo.');
    const typed = files.map((f) => ({ file: f, type: sniffImage(f.buffer) }));
    if (typed.some((t) => !t.type)) throw bad('One of those files is not a supported image (use JPG, PNG, WebP or GIF).');
    const scans = typed.map((t) => images.save(req.user.id, t.file.buffer));

    let draft = null;
    let method = 'ocr';
    let ocrText = '';
    let warning = '';
    if (aiEnabled()) {
      try {
        const ai = await aiReadImages(typed.map((t) => ({ buffer: t.file.buffer, mimeType: t.type.mime })));
        if (ai.found) { draft = ai; method = 'ai'; }
        else warning = "We couldn't find a recipe in that photo.";
      } catch (e) {
        console.warn('AI photo read failed, using OCR:', e.message);
      }
    }
    if (!draft) {
      const texts = [];
      let conf = 0;
      for (const t of typed) {
        if (t.type.ext === 'avif' || t.type.ext === 'gif') continue;
        const r = await ocrImage(t.file.buffer);
        texts.push(r.text);
        conf += r.confidence;
      }
      ocrText = texts.join('\n\n').trim();
      draft = parseRecipeText(ocrText, { ocr: true });
      const avg = texts.length ? conf / texts.length : 0;
      if (!ocrText || ocrText.length < 20) {
        warning = "We couldn't read any text in that photo. Handwriting and blurry photos are hard to read. The photo is saved with the recipe, so you can type in the details below.";
      } else if (avg < 60) {
        warning = 'Parts of this photo were hard to read. Please check the recipe below and fix anything that looks wrong.';
      } else {
        warning = 'Please check the recipe below. Photo reading is good but not perfect.';
      }
    }
    res.json({ draft: { ...draft, scans, source_type: 'photo', method }, ocr_text: ocrText, warning });
  });

  // ---------- backup ----------
  app.get('/api/export', requireUser, (req, res) => {
    const recipes = db.prepare('SELECT * FROM recipes WHERE user_id = ? ORDER BY id').all(req.user.id).map(hydrate);
    const toData = (p) => {
      const buf = p && images.read(req.user.id, p);
      const type = buf && sniffImage(buf);
      return buf && type ? `data:${type.mime};base64,${buf.toString('base64')}` : p;
    };
    const out = {
      app: 'recipe-box',
      version: 1,
      exported_at: new Date().toISOString(),
      categories: categoriesFor(req.user.id).map((c) => c.name),
      recipes: recipes.map((r) => ({
        title: r.title, description: r.description, image: toData(r.image), scans: r.scans.map(toData),
        source_url: r.source_url, source_name: r.source_name, source_type: r.source_type, servings: r.servings,
        prep_minutes: r.prep_minutes, cook_minutes: r.cook_minutes, total_minutes: r.total_minutes,
        ingredients: r.ingredients, instructions: r.instructions, notes: r.notes, rating: r.rating, favorite: r.favorite,
        original: r.original, categories: r.categories.map((c) => c.name), created_at: r.created_at,
        cooks: r.cooks.map((c) => ({ cooked_on: c.cooked_on, rating: c.rating, note: c.note })),
      })),
    };
    res.set('Content-Disposition', `attachment; filename="recipe-box-backup-${today()}.json"`);
    res.json(out);
  });

  app.post('/api/import/backup', requireUser, (req, res) => {
    const data = req.body;
    if (!data || data.app !== 'recipe-box' || !Array.isArray(data.recipes)) throw bad("That file isn't a Recipe Box backup.");
    const userId = req.user.id;
    const fromData = (v) => {
      const m = String(v || '').match(/^data:image\/[\w+.-]+;base64,(.+)$/);
      if (!m) return /^https?:\/\//.test(String(v || '')) ? String(v) : null;
      try { return images.save(userId, Buffer.from(m[1], 'base64')); } catch { return null; }
    };
    const catId = (name) => {
      const n = str(name, 50);
      if (!n) return null;
      const ex = db.prepare('SELECT id FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE').get(userId, n);
      if (ex) return ex.id;
      return Number(db.prepare('INSERT INTO categories (user_id, name) VALUES (?, ?)').run(userId, n).lastInsertRowid);
    };
    let count = 0;
    tx(db, () => {
      for (const name of Array.isArray(data.categories) ? data.categories : []) catId(name);
      const existing = new Set(db.prepare('SELECT title, source_url FROM recipes WHERE user_id = ?').all(userId).map((r) => `${r.title}|${r.source_url || ''}`));
      for (const raw of data.recipes.slice(0, 5000)) {
        if (!raw || typeof raw !== 'object') continue;
        const scans = (Array.isArray(raw.scans) ? raw.scans : []).map(fromData).filter((p) => p && images.isOwnPath(userId, p));
        const d = cleanRecipeInput({ ...raw, scans, source_type: raw.source_type || 'backup' }, userId);
        if (existing.has(`${d.title}|${d.source_url || ''}`)) continue; // skip duplicates when restoring twice
        const image = fromData(raw.image);
        const original = raw.original && typeof raw.original === 'object' ? JSON.stringify(raw.original) : null;
        const created = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(String(raw.created_at || '')) ? String(raw.created_at).replace('T', ' ') : null;
        const ids = (Array.isArray(raw.categories) ? raw.categories : []).map(catId).filter(Boolean);
        const id = insertRecipe(userId, d, image, ids, original, created);
        for (const c of Array.isArray(raw.cooks) ? raw.cooks : []) {
          const date = /^\d{4}-\d{2}-\d{2}$/.test(String(c?.cooked_on)) ? c.cooked_on : today();
          db.prepare('INSERT INTO cook_logs (recipe_id, user_id, cooked_on, rating, note) VALUES (?, ?, ?, ?, ?)').run(id, userId, date, intIn(c?.rating, 0, 5, 0), str(c?.note, 5000));
        }
        count++;
      }
    });
    res.json({ imported: count });
  });

  // ---------- static files & app shell ----------
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(express.static(PUBLIC_DIR, {
    setHeaders(res, file) {
      if (file.endsWith('sw.js') || file.endsWith('.html')) res.set('Cache-Control', 'no-cache');
    },
  }));
  const shell = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  app.get('/{*splat}', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(shell);
  });

  // ---------- errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That photo is too large (25 MB max).'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Too many photos at once (8 max).' : 'Upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too large to upload.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
    const status = err.status && err.status < 600 ? err.status : 500;
    if (status >= 500 && !(err instanceof HttpError)) console.error(err);
    res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on our end. Please try again.' : err.message });
  });

  app.locals.db = db;
  return app;
}
