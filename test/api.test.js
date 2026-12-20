import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { shutdownOcr } from '../server/import/ocr.js';

// A tiny 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let server;
let fixtures;
let base;
let fixtureBase;
let dataDir;
let mainApp;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, { body, form, headers = {}, raw = false } = {}) {
    const h = { 'X-Requested-With': 'fetch', ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) {
      const [pair] = c.split(';');
      if (pair.startsWith('rb_session=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    if (raw) return res;
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  }
  get(u, o) { return this.req('GET', u, o); }
  post(u, body, o = {}) { return this.req('POST', u, { body, ...o }); }
  put(u, body) { return this.req('PUT', u, { body }); }
  patch(u, body) { return this.req('PATCH', u, { body }); }
  del(u, body) { return this.req('DELETE', u, { body }); }
}

async function signup(name, email) {
  const c = new Client();
  const r = await c.post('/api/auth/register', { name, email, password: 'correct horse' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipebox-test-'));
  mainApp = createApp({ dataDir, allowPrivateUrls: true, bcryptRounds: 4, secureCookies: false, maxAttempts: 10000 });
  server = await new Promise((r) => { const s = mainApp.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;

  fixtures = http.createServer((req, res) => {
    if (req.url === '/recipe') {
      res.setHeader('Content-Type', 'text/html');
      res.end(`<html><head><title>Chili</title><script type="application/ld+json">${JSON.stringify({
        '@type': 'Recipe', name: 'Fixture Chili', image: `${fixtureBase}/pic.png`, recipeYield: '6',
        recipeIngredient: ['2 lb beef', '1 can beans'], recipeInstructions: ['Brown beef.', 'Simmer.'], recipeCategory: 'Main Dishes',
      })}</script></head><body>Ads ads ads</body></html>`);
    } else if (req.url === '/pic.png') {
      res.setHeader('Content-Type', 'image/png');
      res.end(PNG);
    } else if (req.url === '/redirect') {
      res.statusCode = 302;
      res.setHeader('Location', '/recipe');
      res.end();
    } else if (req.url === '/blocked') {
      res.statusCode = 403;
      res.end('nope');
    } else if (req.url === '/norecipe') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<html><body><p>Just a blog post.</p></body></html>');
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise((r) => fixtures.listen(0, r));
  fixtureBase = `http://127.0.0.1:${fixtures.address().port}`;
});

after(async () => {
  server?.close();
  fixtures?.close();
  await shutdownOcr();
  mainApp?.locals.db.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
});

test('signup, session, logout, login', async () => {
  const c = new Client();
  assert.equal((await c.get('/api/me')).data.user, null);
  let r = await c.post('/api/auth/register', { name: 'Dad', email: 'Dad@Example.com', password: 'short' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /8 characters/);
  r = await c.post('/api/auth/register', { name: '', email: 'dad@example.com', password: 'longenough' });
  assert.equal(r.status, 400);
  r = await c.post('/api/auth/register', { name: 'Dad', email: 'not-an-email', password: 'longenough' });
  assert.equal(r.status, 400);
  r = await c.post('/api/auth/register', { name: 'Dad', email: 'Dad@Example.com', password: 'longenough' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, 'dad@example.com');
  assert.equal((await c.get('/api/me')).data.user.name, 'Dad');

  // Default categories are created.
  const cats = (await c.get('/api/categories')).data.categories;
  assert.ok(cats.some((x) => x.name === 'Desserts'));

  // Duplicate email (any case) is refused.
  r = await new Client().post('/api/auth/register', { name: 'X', email: 'DAD@example.com', password: 'longenough' });
  assert.equal(r.status, 409);

  await c.post('/api/auth/logout', {});
  assert.equal((await c.get('/api/me')).data.user, null);
  assert.equal((await c.get('/api/recipes')).status, 401);

  r = await c.post('/api/auth/login', { email: 'dad@example.com', password: 'wrong password' });
  assert.equal(r.status, 401);
  r = await c.post('/api/auth/login', { email: ' DAD@example.com ', password: 'longenough' });
  assert.equal(r.status, 200);
  assert.equal((await c.get('/api/me')).data.user.name, 'Dad');
});

test('requests without the app header are blocked (CSRF)', async () => {
  const c = await signup('Csrf', 'csrf@example.com');
  const res = await fetch(base + '/api/recipes', { method: 'POST', headers: { Cookie: c.cookie, 'Content-Type': 'application/json' }, body: '{"title":"x"}' });
  assert.equal(res.status, 403);
});

test('recipe create, read, list, search, update, patch, delete', async () => {
  const c = await signup('Cook', 'cook@example.com');
  const cats = (await c.get('/api/categories')).data.categories;
  const dessert = cats.find((x) => x.name === 'Desserts');

  let r = await c.post('/api/recipes', {
    title: '  Apple Pie  ', ingredients: ['6 apples', '', '1 cup sugar'], instructions: 'Peel.\nBake.',
    servings: '8', prep_minutes: '20', cook_minutes: 'abc', category_ids: [dessert.id, 999999], rating: 9,
  });
  assert.equal(r.status, 201);
  const pie = r.data.recipe;
  assert.equal(pie.title, 'Apple Pie');
  assert.deepEqual(pie.ingredients, ['6 apples', '1 cup sugar']);
  assert.deepEqual(pie.instructions, ['Peel.', 'Bake.']);
  assert.equal(pie.prep_minutes, 20);
  assert.equal(pie.cook_minutes, null);
  assert.equal(pie.rating, 5);
  assert.deepEqual(pie.categories.map((x) => x.name), ['Desserts']);
  assert.equal(pie.original.title, 'Apple Pie');

  r = await c.post('/api/recipes', { title: '', ingredients: ['2 eggs'] });
  assert.equal(r.data.recipe.title, 'Untitled recipe');
  await c.post('/api/recipes', { title: 'Omelette', ingredients: ['3 eggs', 'cheese'], notes: 'Use the cast iron pan' });

  let list = (await c.get('/api/recipes')).data;
  assert.equal(list.total, 3);
  assert.equal(list.recipes[0].title, 'Omelette'); // newest first
  list = (await c.get('/api/recipes?q=eggs')).data;
  assert.equal(list.recipes.length, 2);
  list = (await c.get('/api/recipes?q=cast%20iron')).data;
  assert.deepEqual(list.recipes.map((x) => x.title), ['Omelette']);
  list = (await c.get('/api/recipes?q=%25')).data; // a literal % should not match everything
  assert.equal(list.recipes.length, 0);
  list = (await c.get(`/api/recipes?category=${dessert.id}`)).data;
  assert.deepEqual(list.recipes.map((x) => x.title), ['Apple Pie']);
  list = (await c.get('/api/recipes?category=none')).data;
  assert.equal(list.recipes.length, 2);
  list = (await c.get('/api/recipes?sort=az')).data;
  assert.deepEqual(list.recipes.map((x) => x.title), ['Apple Pie', 'Omelette', 'Untitled recipe']);

  // Tweak it; the original stays.
  r = await c.put(`/api/recipes/${pie.id}`, { title: 'Dad’s Apple Pie', ingredients: ['7 apples', '1 cup sugar', 'cinnamon'] });
  assert.equal(r.status, 200);
  assert.equal(r.data.recipe.title, 'Dad’s Apple Pie');
  assert.deepEqual(r.data.recipe.instructions, ['Peel.', 'Bake.'], 'fields not sent are kept');
  assert.equal(r.data.recipe.original.title, 'Apple Pie');
  assert.deepEqual(r.data.recipe.categories.map((x) => x.name), ['Desserts'], 'categories kept when not sent');

  r = await c.patch(`/api/recipes/${pie.id}`, { rating: 4, favorite: true, notes: 'Less sugar next time' });
  assert.equal(r.data.recipe.rating, 4);
  assert.equal(r.data.recipe.favorite, true);
  assert.equal(r.data.recipe.notes, 'Less sugar next time');
  list = (await c.get('/api/recipes?favorite=1')).data;
  assert.equal(list.recipes.length, 1);

  r = await c.post(`/api/recipes/${pie.id}/restore-original`, {});
  assert.equal(r.data.recipe.title, 'Apple Pie');
  assert.deepEqual(r.data.recipe.ingredients, ['6 apples', '1 cup sugar']);
  assert.equal(r.data.recipe.notes, 'Less sugar next time', 'notes survive restore');

  r = await c.post(`/api/recipes/${pie.id}/duplicate`, {});
  assert.equal(r.status, 201);
  assert.equal(r.data.recipe.title, 'Apple Pie (my version)');
  assert.deepEqual(r.data.recipe.categories.map((x) => x.name), ['Desserts']);

  r = await c.del(`/api/recipes/${pie.id}`);
  assert.equal(r.status, 200);
  assert.equal((await c.get(`/api/recipes/${pie.id}`)).status, 404);
  assert.equal((await c.get('/api/recipes/abc')).status, 404);
});

test('cook journal', async () => {
  const c = await signup('Journal', 'journal@example.com');
  const { recipe } = (await c.post('/api/recipes', { title: 'Stew' })).data;
  let r = await c.post(`/api/recipes/${recipe.id}/cooks`, { cooked_on: '2026-11-01', rating: 3, note: 'Too salty' });
  assert.equal(r.status, 201);
  r = await c.post(`/api/recipes/${recipe.id}/cooks`, { cooked_on: 'garbage', rating: 5 });
  assert.equal(r.data.recipe.cooks.length, 2);
  assert.equal(r.data.recipe.cooks[1].note, 'Too salty');
  const list = (await c.get('/api/recipes?sort=cooked')).data.recipes;
  assert.equal(list[0].cook_count, 2);
  r = await c.del(`/api/cooks/${r.data.recipe.cooks[0].id}`);
  assert.equal(r.data.recipe.cooks.length, 1);
});

test('users cannot see or change each other’s data', async () => {
  const a = await signup('Alice', 'alice@example.com');
  const b = await signup('Bob', 'bob@example.com');
  const img = new FormData();
  img.append('image', new Blob([PNG], { type: 'image/png' }), 'x.png');
  const up = await a.req('POST', '/api/uploads', { form: img });
  assert.equal(up.status, 201);
  const { recipe } = (await a.post('/api/recipes', { title: 'Secret Sauce', image: up.data.path })).data;
  const aliceCat = (await a.get('/api/categories')).data.categories[0];

  assert.equal((await b.get(`/api/recipes/${recipe.id}`)).status, 404);
  assert.equal((await b.put(`/api/recipes/${recipe.id}`, { title: 'hacked' })).status, 404);
  assert.equal((await b.patch(`/api/recipes/${recipe.id}`, { rating: 1 })).status, 404);
  assert.equal((await b.del(`/api/recipes/${recipe.id}`)).status, 404);
  assert.equal((await b.post(`/api/recipes/${recipe.id}/cooks`, {})).status, 404);
  assert.equal((await b.post(`/api/recipes/${recipe.id}/duplicate`, {})).status, 404);
  assert.equal((await b.post('/api/shopping', { items: ['x'], recipe_id: recipe.id })).status, 404);
  assert.equal((await b.del(`/api/categories/${aliceCat.id}`)).status, 404);
  assert.equal((await b.get('/api/recipes')).data.total, 0);
  // Bob can't attach Alice's image or her category to his recipe.
  const bobs = (await b.post('/api/recipes', { title: 'Mine', image: up.data.path, category_ids: [aliceCat.id] })).data.recipe;
  assert.equal(bobs.image, null);
  assert.deepEqual(bobs.categories, []);
  // Images are private.
  assert.equal((await b.req('GET', up.data.path, { raw: true })).status, 404);
  assert.equal((await new Client().req('GET', up.data.path, { raw: true })).status, 401);
  assert.equal((await a.req('GET', up.data.path, { raw: true })).status, 200);
  assert.equal((await a.get(`/api/recipes/${recipe.id}`)).data.recipe.title, 'Secret Sauce');
});

test('categories CRUD', async () => {
  const c = await signup('Cats', 'cats@example.com');
  let r = await c.post('/api/categories', { name: 'Holiday' });
  assert.equal(r.status, 201);
  const id = r.data.category.id;
  r = await c.post('/api/categories', { name: 'holiday' });
  assert.equal(r.data.category.id, id, 'same name returns the existing category');
  r = await c.put(`/api/categories/${id}`, { name: 'Desserts' });
  assert.equal(r.status, 409);
  r = await c.put(`/api/categories/${id}`, { name: 'Holidays' });
  assert.equal(r.status, 200);
  const { recipe } = (await c.post('/api/recipes', { title: 'Ham', category_ids: [id] })).data;
  let cats = (await c.get('/api/categories')).data.categories;
  assert.equal(cats.find((x) => x.id === id).count, 1);
  await c.del(`/api/categories/${id}`);
  cats = (await c.get('/api/categories')).data.categories;
  assert.ok(!cats.some((x) => x.id === id));
  assert.equal((await c.get(`/api/recipes/${recipe.id}`)).data.recipe.title, 'Ham', 'recipe survives category delete');
});

test('shopping list', async () => {
  const c = await signup('Shop', 'shop@example.com');
  const { recipe } = (await c.post('/api/recipes', { title: 'Tacos' })).data;
  let r = await c.post('/api/shopping', { items: ['tortillas', 'beef', ''], recipe_id: recipe.id });
  assert.equal(r.data.items.length, 2);
  assert.equal(r.data.items[0].recipe_title, 'Tacos');
  r = await c.post('/api/shopping', { items: [] });
  assert.equal(r.status, 400);
  const id = (await c.get('/api/shopping')).data.items[0].id;
  r = await c.patch(`/api/shopping/${id}`, { checked: true });
  assert.equal(r.data.items.find((i) => i.id === id).checked, true);
  r = await c.del('/api/shopping?checked=1');
  assert.equal(r.data.items.length, 1);
  await c.del(`/api/recipes/${recipe.id}`);
  r = await c.get('/api/shopping');
  assert.equal(r.data.items.length, 1, 'items survive recipe delete');
  assert.equal(r.data.items[0].recipe_title, null);
  r = await c.del('/api/shopping');
  assert.equal(r.data.items.length, 0);
});

test('import from link (with redirect), saves the photo locally', async () => {
  const c = await signup('Linker', 'link@example.com');
  let r = await c.post('/api/import/url', { url: `Look at this! ${fixtureBase}/redirect` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data.draft;
  assert.equal(d.title, 'Fixture Chili');
  assert.equal(d.source_url, `${fixtureBase}/recipe`);
  assert.deepEqual(d.ingredients, ['2 lb beef', '1 can beans']);
  assert.ok(d.suggested_categories.includes('Main Dishes'));

  r = await c.post('/api/recipes', { ...d });
  assert.match(r.data.recipe.image, /^\/images\/\d+\/[a-f0-9-]+\.png$/, 'remote image downloaded');
  assert.equal(r.data.recipe.source_type, 'url');

  r = await c.post('/api/import/url', { url: `${fixtureBase}/blocked` });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /Paste text/);
  r = await c.post('/api/import/url', { url: `${fixtureBase}/norecipe` });
  assert.equal(r.status, 422);
  r = await c.post('/api/import/url', { url: `${fixtureBase}/pic.png` });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /picture/);
  r = await c.post('/api/import/url', { url: 'not a link at all' });
  assert.equal(r.status, 400);
  r = await c.post('/api/import/url', { url: 'ftp://example.com/x' });
  assert.equal(r.status, 400);
});

test('import from link refuses private addresses in normal mode', async () => {
  const app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'rb-ssrf-')), bcryptRounds: 4 });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const saved = base;
  base = `http://127.0.0.1:${s.address().port}`;
  try {
    const c = await signup('Ssrf', 'ssrf@example.com');
    for (const url of [`${fixtureBase}/recipe`, 'http://localhost:1/x', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/']) {
      const r = await c.post('/api/import/url', { url });
      assert.equal(r.status, 400, url);
      assert.match(r.data.error, /private/);
    }
    // Images pointing at private addresses are not downloaded either.
    const r = await c.post('/api/recipes', { title: 'x', image: `${fixtureBase}/pic.png` });
    assert.ok(!String(r.data.recipe.image).startsWith('/images/'));
  } finally {
    base = saved;
    s.close();
  }
});

test('import from page HTML (bookmark button)', async () => {
  const c = await signup('Bookmark', 'bm@example.com');
  const html = `<html><head><script type="application/ld+json">{"@type":"Recipe","name":"Blocked Site Stew","recipeIngredient":["1 carrot"],"recipeInstructions":"Cook it."}</script></head></html>`;
  let r = await c.post('/api/import/html', { url: 'https://blocked.example/stew', html });
  assert.equal(r.status, 200);
  assert.equal(r.data.draft.title, 'Blocked Site Stew');
  assert.equal(r.data.draft.source_name, 'blocked.example');
  r = await c.post('/api/import/html', { url: 'javascript:alert(1)', html });
  assert.equal(r.status, 400);
});

test('import from pasted text', async () => {
  const c = await signup('Paster', 'paste@example.com');
  const r = await c.post('/api/import/text', { text: 'Tea\nIngredients\n1 tea bag\n1 cup water\nDirections\nBoil water.\nSteep.' });
  assert.equal(r.status, 200);
  assert.equal(r.data.draft.title, 'Tea');
  assert.equal(r.data.draft.ingredients.length, 2);
  assert.equal((await c.post('/api/import/text', { text: '  ' })).status, 400);
});

test('photo import rejects non-images and too many files', async () => {
  const c = await signup('Photo', 'photo@example.com');
  let form = new FormData();
  form.append('images', new Blob(['hello'], { type: 'image/jpeg' }), 'fake.jpg');
  let r = await c.req('POST', '/api/import/photos', { form });
  assert.equal(r.status, 400);
  form = new FormData();
  for (let i = 0; i < 9; i++) form.append('images', new Blob([PNG], { type: 'image/png' }), `p${i}.png`);
  r = await c.req('POST', '/api/import/photos', { form });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /8 max/);
  r = await c.req('POST', '/api/import/photos', { form: new FormData() });
  assert.equal(r.status, 400);
});

test('photo import reads a printed recipe (OCR)', { timeout: 180000 }, async () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'recipe-card.png');
  if (!fs.existsSync(file)) {
    console.log('skipping OCR test: run `node scripts/make-test-images.js` first');
    return;
  }
  const c = await signup('Scanner', 'scan@example.com');
  const form = new FormData();
  form.append('images', new Blob([fs.readFileSync(file)], { type: 'image/png' }), 'card.png');
  const r = await c.req('POST', '/api/import/photos', { form });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data.draft;
  assert.match(d.title, /Oatmeal Cookies/i);
  assert.ok(d.ingredients.length >= 5, JSON.stringify(d.ingredients));
  assert.ok(d.instructions.length >= 3, JSON.stringify(d.instructions));
  assert.ok(d.ingredients.includes('1 cup butter, softened'), JSON.stringify(d.ingredients));
  assert.ok(d.ingredients.includes('1 1/2 cups all-purpose flour'), JSON.stringify(d.ingredients));
  assert.equal(d.servings, '24 cookies');
  assert.equal(d.prep_minutes, 15);
  assert.equal(d.instructions.length, 4);
  assert.equal(d.scans.length, 1);
  // Save it with the scan attached.
  const saved = (await c.post('/api/recipes', { ...d })).data.recipe;
  assert.equal(saved.scans.length, 1);
  assert.equal((await c.req('GET', saved.scans[0], { raw: true })).status, 200);
});

test('backup export and restore round-trip', async () => {
  const a = await signup('Backer', 'backup@example.com');
  const form = new FormData();
  form.append('image', new Blob([PNG], { type: 'image/png' }), 'x.png');
  const img = (await a.req('POST', '/api/uploads', { form })).data.path;
  await a.post('/api/categories', { name: 'Family' });
  const fam = (await a.get('/api/categories')).data.categories.find((x) => x.name === 'Family');
  const { recipe } = (await a.post('/api/recipes', { title: 'Meatloaf', image: img, ingredients: ['1 lb beef'], category_ids: [fam.id], rating: 5 })).data;
  await a.post(`/api/recipes/${recipe.id}/cooks`, { cooked_on: '2026-10-10', rating: 5, note: 'Perfect' });
  await a.put(`/api/recipes/${recipe.id}`, { title: 'Meatloaf v2' });

  const res = await a.req('GET', '/api/export', { raw: true });
  assert.match(res.headers.get('content-disposition'), /attachment/);
  const backup = await res.json();
  assert.equal(backup.recipes.length, 1);
  assert.match(backup.recipes[0].image, /^data:image\/png;base64,/);

  const b = await signup('Restorer', 'restore@example.com');
  let r = await b.post('/api/import/backup', backup);
  assert.equal(r.data.imported, 1);
  r = await b.post('/api/import/backup', backup);
  assert.equal(r.data.imported, 0, 'restoring twice does not duplicate');
  const list = (await b.get('/api/recipes')).data.recipes;
  assert.equal(list[0].title, 'Meatloaf v2');
  const full = (await b.get(`/api/recipes/${list[0].id}`)).data.recipe;
  assert.equal(full.original.title, 'Meatloaf');
  assert.equal(full.cooks[0].note, 'Perfect');
  assert.deepEqual(full.categories.map((x) => x.name), ['Family']);
  assert.match(full.image, /^\/images\//);
  assert.equal((await b.req('GET', full.image, { raw: true })).status, 200);

  assert.equal((await b.post('/api/import/backup', { hello: 1 })).status, 400);
});

test('change password signs out other devices; delete account', async () => {
  const phone = await signup('Pw', 'pw@example.com');
  const laptop = new Client();
  await laptop.post('/api/auth/login', { email: 'pw@example.com', password: 'correct horse' });
  assert.equal((await laptop.get('/api/me')).data.user.name, 'Pw');
  let r = await phone.put('/api/me/password', { current: 'wrong', password: 'new password 1' });
  assert.equal(r.status, 400);
  r = await phone.put('/api/me/password', { current: 'correct horse', password: 'new password 1' });
  assert.equal(r.status, 200);
  assert.equal((await laptop.get('/api/me')).data.user, null);
  assert.equal((await phone.get('/api/me')).data.user.name, 'Pw');

  r = await phone.put('/api/me', { name: 'Papa' });
  assert.equal(r.data.user.name, 'Papa');

  await phone.post('/api/recipes', { title: 'Gone soon' });
  r = await phone.del('/api/me', { password: 'nope' });
  assert.equal(r.status, 400);
  r = await phone.del('/api/me', { password: 'new password 1' });
  assert.equal(r.status, 200);
  r = await new Client().post('/api/auth/login', { email: 'pw@example.com', password: 'new password 1' });
  assert.equal(r.status, 401);
});

test('login is rate limited', async () => {
  const app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'rb-rate-')), bcryptRounds: 4 });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const saved = base;
  base = `http://127.0.0.1:${s.address().port}`;
  try {
    const c = new Client();
    let last;
    for (let i = 0; i < 12; i++) last = await c.post('/api/auth/login', { email: 'brute@example.com', password: 'x' + i });
    assert.equal(last.status, 429);
  } finally {
    base = saved;
    s.close();
  }
});

test('app shell is served for page URLs; unknown API is JSON 404', async () => {
  const res = await fetch(base + '/recipe/123');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<main id="app">/);
  const api = await fetch(base + '/api/nope');
  assert.equal(api.status, 404);
  assert.equal((await api.json()).error, 'Not found.');
  const share = await fetch(base + '/share?url=https://x.com');
  assert.equal(share.status, 200);
});
