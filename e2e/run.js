// End-to-end user scenarios in a real browser (Chromium via Playwright).
// Usage: node e2e/run.js            (screenshots go to e2e/screenshots/)
//        node e2e/run.js 1 5        only these scenarios; separate runs can go at the same time
import { chromium, devices } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startServer } from '../scripts/serve.js';
import ExcelJS from 'exceljs';

const SHOTS = path.resolve('e2e/screenshots');
const only = process.argv.slice(2);
if (only.includes('2') && !only.includes('1')) only.unshift('1'); // 2 restores the backup made in 1
const want = (n) => !only.length || only.includes(String(n));
if (!only.length) fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

// ---------- servers ----------
// The website is served locally and talks to the real Supabase project.
// Test accounts use unique addresses and are deleted at the end.
const RUN = Date.now().toString(36) + only.join('');
const email = (who) => `rb-e2e-${RUN}-${who}@example.com`;
const site = await startServer(0); // any free port
const BASE = `http://localhost:${site.address().port}`;
const LIVE_RECIPE = 'https://www.bbcgoodfood.com/recipes/easy-pancakes';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipebox-e2e-'));

const fixtures = http.createServer((req, res) => {
  if (req.url.startsWith('/chili')) {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><html><head><title>World's Best Chili | Ad Heavy Recipes</title>
      <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Recipe', name: "World's Best Chili",
        description: 'A hearty, smoky beef chili.',
        image: `${FIX}/photo.png`, recipeYield: '6 servings', prepTime: 'PT20M', cookTime: 'PT1H30M', totalTime: 'PT1H50M',
        recipeIngredient: ['2 lb ground beef', '1 large onion, diced', '2 (15 oz) cans kidney beans', '1 1/2 tablespoons chili powder', '1/2 teaspoon salt'],
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Brown the beef and onion in a large pot.' },
          { '@type': 'HowToStep', text: 'Stir in the beans and chili powder.' },
          { '@type': 'HowToStep', text: 'Simmer for 90 minutes, stirring now and then.' },
        ],
        recipeCategory: 'Main Dish',
      })}</script></head><body><h1>Long story...</h1><div class="popup">SUBSCRIBE!</div></body></html>`);
  } else if (req.url === '/photo.png') {
    res.setHeader('Content-Type', 'image/png');
    res.end(fs.readFileSync('test/fixtures/recipe-card.png'));
  } else { res.statusCode = 404; res.end(); }
});
await new Promise((r) => fixtures.listen(0, r));
const FIX = `http://localhost:${fixtures.address().port}`;

// ---------- harness ----------
const browser = await chromium.launch();
const problems = [];
let passed = 0;

async function newPage(name, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`[${name}] page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.text().includes('Using the basic photo reader')) problems.push(`[${name}] fell back to the old photo reader: ${m.text()}`);
    if (m.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of (400|401|403|404|406|422|502)/.test(m.text())) {
      problems.push(`[${name}] console: ${m.text()}`);
    }
  });
  page.on('dialog', (d) => { problems.push(`[${name}] unexpected native dialog: ${d.message()}`); d.dismiss(); });
  return page;
}

async function shot(page, name, full = true) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full });
}

async function step(name, page, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    problems.push(`${name}: ${e.message.split('\n')[0]}`);
    console.log(`  ✖ ${name}\n      ${e.message.split('\n').slice(0, 3).join('\n      ')}`);
    await page.screenshot({ path: path.join(SHOTS, `FAIL-${name.replace(/\W+/g, '-')}.png`), fullPage: true }).catch(() => {});
  }
}

// Deletes the signed-in test account through the Account page (also tests the delete-account function).
async function deleteAccount(page, password) {
  await page.goto(BASE + '/#/account');
  await page.click('#delete');
  await page.fill('#del-pw', password);
  await page.click('.modal button[type=submit]');
  await page.waitForURL(/\/signup/, { timeout: 30000 });
}

const toast = (page, text, timeout = 8000) => page.locator('.toast', { hasText: text }).first().waitFor({ timeout });

// =====================================================================
if (want(1)) {
  console.log('\nScenario 1: Dad signs up on his computer and saves a recipe from a link');
  const page = await newPage('desktop');
  await step('logged-out visitor is sent to the login page', page, async () => {
    await page.goto(BASE + '/');
    await page.waitForURL(/#\/login/);
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    await shot(page, '01-login-desktop');
  });
  await step('wrong password shows a friendly error', page, async () => {
    await page.fill('#email', email('nobody'));
    await page.fill('#password', 'whatever123');
    await page.click('button[type=submit]');
    await page.locator('.error-box', { hasText: 'incorrect' }).waitFor();
  });
  await step('create an account', page, async () => {
    await page.click('text=Create an account');
    await page.waitForURL(/\/signup/);
    await page.fill('#name', 'Dad');
    await page.fill('#email', email('dad'));
    await page.fill('#password', 'short');
    await page.click('button[type=submit]');
    await page.locator('.error-box', { hasText: '8 characters' }).waitFor();
    await page.fill('#password', 'grillmaster');
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: "Dad's Recipes" }).waitFor();
    await page.getByText('Your recipe box is empty').waitFor();
    await shot(page, '02-empty-library');
  });
  await step('add hub shows all the ways to add', page, async () => {
    await page.click('.top-nav >> text=Add recipe');
    for (const t of ['Paste a link', 'Take a photo', 'Choose photos', 'Paste text', 'Type it in']) await page.locator('.add-option strong', { hasText: t }).waitFor();
    await shot(page, '03-add-hub');
  });
  await step('paste a link from a real recipe site → review → save', page, async () => {
    await page.click('text=Paste a link');
    await page.fill('#url', `Look at these! ${LIVE_RECIPE}`);
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 40000 });
    assert.match(await page.inputValue('#title'), /pancake/i);
    assert.match(await page.inputValue('#ingredients'), /flour/i);
    await shot(page, '04-review-import');
    await page.click('#save');
    await page.waitForURL(/\/recipe\/\d+$/, { timeout: 40000 });
    await page.getByRole('heading', { name: /pancake/i }).waitFor();
    // The photo was copied into the private photo storage.
    const src = await page.locator('.recipe-hero img').getAttribute('src');
    assert.match(src, /\/storage\/v1\/object\/sign\/photos\//);
    await page.waitForFunction(() => document.querySelector('.recipe-hero img')?.naturalWidth > 0, null, { timeout: 15000 });
  });
  await step('bookmark button saves a page that is open in the browser', page, async () => {
    await page.click('.top-nav >> text=Add recipe');
    const href = await page.locator('.bookmarklet').getAttribute('href');
    const recipeTab = await page.context().newPage();
    await recipeTab.goto(`${FIX}/chili`);
    const [popup] = await Promise.all([
      page.context().waitForEvent('page'),
      recipeTab.evaluate((code) => { (0, eval)(decodeURIComponent(code.replace(/^javascript:/, ''))); }, href),
    ]);
    await popup.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 30000 });
    assert.equal(await popup.inputValue('#title'), "World's Best Chili");
    assert.match(await popup.inputValue('#ingredients'), /2 lb ground beef/);
    assert.equal(await popup.inputValue('#prep'), '20');
    // "Main Dish" from the site is matched to the "Main Dishes" category.
    assert.equal(await popup.locator('#cats .chip.on').count(), 1);
    assert.match(await popup.locator('#cats .chip.on').innerText(), /Main Dishes/);
    assert.ok(!(await popup.content()).includes('SUBSCRIBE'));
    await popup.click('#save');
    await popup.waitForURL(/\/recipe\/\d+$/);
    const url = popup.url();
    await popup.close();
    await recipeTab.close();
    await page.goto(url);
    await page.getByRole('heading', { name: "World's Best Chili" }).waitFor();
    await shot(page, '05-recipe-page');
  });
  await step('rate, favorite, scale, check off', page, async () => {
    await page.locator('#stars button').nth(4).click();
    await toast(page, 'Rated 5 stars');
    await page.click('#fav');
    await page.locator('#fav[aria-pressed="true"]').waitFor();
    await page.click('.scaler button:has-text("2×")');
    await page.locator('.ing-list', { hasText: '4 lb ground beef' }).waitFor();
    await page.locator('.ing-list', { hasText: '3 tablespoons chili powder' }).waitFor();
    await page.locator('.fact', { hasText: '12' }).waitFor(); // servings doubled
    await page.locator('.ing-list input[type=checkbox]').first().check();
    await page.locator('.step-list li.step').first().click();
    assert.ok(await page.locator('.step-list li.step').first().evaluate((el) => el.classList.contains('done')));
  });
  await step('notes autosave and survive reload', page, async () => {
    await page.fill('#notes', 'Add a square of dark chocolate at the end.');
    await page.locator('#note-state', { hasText: 'Saved' }).waitFor({ timeout: 5000 });
    await page.reload();
    assert.equal(await page.inputValue('#notes'), 'Add a square of dark chocolate at the end.');
    // Scale and check-offs remembered during the session.
    await page.locator('.ing-list', { hasText: '4 lb ground beef' }).waitFor();
    assert.ok(await page.locator('.ing-list input[type=checkbox]').first().isChecked());
  });
  await step('cooking journal entry', page, async () => {
    await page.click('#made');
    await page.locator('#cook-stars button').nth(3).click();
    await page.fill('#cook-note', 'Kids loved it. Use less salt.');
    await page.click('.modal button[type=submit]');
    await toast(page, 'cooking journal');
    await page.locator('.journal-entry', { hasText: 'Kids loved it' }).waitFor();
    await page.getByText('Made 1 time').waitFor();
  });
  await step('add ingredients to shopping list', page, async () => {
    await page.click('#shop');
    await page.locator('.modal input[type=checkbox]').nth(4).uncheck(); // already have salt
    await page.click('.modal [data-add]');
    await toast(page, 'Added 4 items');
    await page.click('.top-nav >> text=Shopping list');
    await page.click('[data-how=recipe]');
    await page.locator('.shop-group', { hasText: "World's Best Chili" }).waitFor();
    assert.equal(await page.locator('.shop-list li').count(), 4);
    await page.locator('.shop-list', { hasText: '4 lb ground beef' }).waitFor(); // scaled amount
    await page.fill('#new', 'milk, eggs');
    await page.click('#add button[type=submit]');
    await page.locator('.shop-group', { hasText: 'Other items' }).waitFor();
    await page.locator('.shop-list input[type=checkbox]').first().click();
    await page.getByText('In the cart (1)').waitFor();
    await shot(page, '06-shopping-list');
    await page.click('#clear-done');
    await page.waitForFunction(() => document.querySelectorAll('.shop-list li').length === 5);
  });
  await step('tweak the recipe, then view and restore the original', page, async () => {
    await page.goto(BASE + '/#/');
    await page.click('.recipe-card');
    await page.click('text=Edit');
    await page.waitForURL(/\/edit$/);
    await page.fill('#ingredients', '2 lb ground beef\n1 large onion, diced\n2 (15 oz) cans kidney beans\n2 tablespoons chili powder\n1 tsp cumin');
    await page.click('#save');
    await toast(page, 'Changes saved');
    await page.locator('.tweak-note', { hasText: 'Edited from the original' }).waitFor();
    await shot(page, '07-edited-note', false);
    await page.click('.tweak-note >> text=View');
    await page.locator('.modal > ul li', { hasText: '1 1/2 tablespoons chili powder' }).waitFor();
    await shot(page, '07-original-version', false);
    await page.locator('.changes .added', { hasText: '1 tsp cumin' }).waitFor();
    await page.click('.modal [data-restore]');
    await page.click('.modal-backdrop:last-child [data-yes]');
    await toast(page, 'Original restored');
    assert.equal(await page.locator('.tweak-note').count(), 0);
    await page.locator('#notes').waitFor();
    assert.equal(await page.inputValue('#notes'), 'Add a square of dark chocolate at the end.');
  });
  await step('hide the edited note, and make my version the original', page, async () => {
    const original = await page.locator('.ing-list li').first().innerText();
    await page.click('text=Edit');
    await page.waitForURL(/\/edit$/);
    const before = await page.inputValue('#ingredients');
    await page.fill('#ingredients', `${before}\n1 bay leaf`);
    await page.click('#save');
    await page.click('.tweak-note .hide');
    assert.equal(await page.locator('.tweak-note').count(), 0);
    await page.reload();
    await page.locator('.ing-list', { hasText: 'bay leaf' }).waitFor();
    assert.equal(await page.locator('.tweak-note').count(), 0, 'stays hidden');
    await page.click('#more');
    await page.click('#more-pop [data-act=original]');
    await page.click('.modal [data-set-original]');
    await page.click('.modal-backdrop:last-child [data-yes]');
    await toast(page, 'now the original');
    await page.click('#more');
    await page.click('#more-pop [data-act=original]');
    await page.locator('.modal li', { hasText: 'bay leaf' }).waitFor();
    assert.equal(await page.locator('.modal [data-restore]').count(), 0);
    await page.click('.modal [data-close]');
    assert.equal(await page.locator('.ing-list li').first().innerText(), original);
  });
  await step('unsaved changes are protected', page, async () => {
    await page.click('text=Edit');
    await page.fill('#title', 'Changed my mind');
    await page.click('.top-nav >> text=Recipes');
    await page.getByRole('heading', { name: 'Discard your changes?' }).waitFor();
    await page.click('.modal [data-no]'); // keep editing
    assert.equal(await page.inputValue('#title'), 'Changed my mind');
    await page.click('#cancel');
    await page.click('.modal [data-yes]');
    await page.getByRole('heading', { name: "World's Best Chili" }).waitFor();
  });
  await step('make a copy to tweak', page, async () => {
    await page.click('#more');
    await page.click('[data-act=copy]');
    await page.waitForURL(/\/edit$/);
    assert.equal(await page.inputValue('#title'), "World's Best Chili (my version)");
    await page.fill('#title', 'Turkey Chili');
    await page.click('#save');
    await page.getByRole('heading', { name: 'Turkey Chili' }).waitFor();
  });
  await step('cooking mode walks through the steps', page, async () => {
    await page.click('text=Start cooking');
    await page.locator('.cook-mode').waitFor();
    await page.getByText('Step 1 of 3').waitFor();
    await shot(page, '08-cook-mode', false);
    await page.click('[data-next]');
    await page.getByText('Step 2 of 3').waitFor();
    await page.click('[data-ings]');
    await page.locator('.cook-ings', { hasText: 'ground beef' }).waitFor();
    await page.click('.cook-ings [data-x]');
    await page.keyboard.press('ArrowRight');
    await page.getByText('Step 3 of 3').waitFor();
    await page.click('.cook-foot [data-close]');
    await page.waitForURL(/\/recipe\/\d+$/);
    assert.equal(await page.locator('.cook-mode').count(), 0);
  });
  await step('delete a recipe', page, async () => {
    await page.click('#more');
    await page.click('[data-act=delete]');
    await page.click('.modal [data-yes]');
    await toast(page, 'Recipe deleted');
    await page.waitForURL(/#\/$/);
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 2);
  });
  await step('type a recipe in by hand (with validation)', page, async () => {
    await page.click('.top-nav >> text=Add recipe');
    await page.click('text=Type it in');
    await page.click('#save');
    await page.locator('.error-box', { hasText: 'give the recipe a name' }).waitFor();
    await page.fill('#title', "Mom's Apple Pie");
    await page.fill('#servings', '8');
    await page.fill('#ingredients', 'For the crust:\n2 1/2 cups flour\n1 cup butter\nFor the filling:\n6 apples\n3/4 cup sugar');
    await page.fill('#instructions', 'Make the crust.\nFill it.\nBake at 375°F for 50 minutes.');
    await page.click('#cats .chip:has-text("Desserts")');
    await page.click('#new-cat');
    await page.fill('#prompt-input', 'Holidays');
    await page.click('.modal button[type=submit]');
    await page.locator('#cats .chip.on', { hasText: 'Holidays' }).waitFor();
    await page.click('#save');
    await page.getByRole('heading', { name: "Mom's Apple Pie" }).waitFor();
    await page.locator('.list-heading', { hasText: 'For the crust' }).waitFor();
    await page.locator('.tag', { hasText: 'Holidays' }).waitFor();
    // Step numbering skips headings.
    const nums = await page.locator('.step-list li.step').count();
    assert.equal(nums, 3);
  });
  await step('paste text import', page, async () => {
    await page.click('.top-nav >> text=Add recipe');
    await page.click('text=Paste text');
    await page.fill('#text', "Aunt Sue's Lemonade\nServes 6\n\nIngredients\n6 lemons\n1 cup sugar\n6 cups water\n\nDirections\n1. Juice the lemons.\n2. Stir everything together and chill.");
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor();
    assert.equal(await page.inputValue('#title'), "Aunt Sue's Lemonade");
    assert.equal(await page.inputValue('#servings'), '6');
    await page.click('#save');
    await page.getByRole('heading', { name: "Aunt Sue's Lemonade" }).waitFor();
  });
  await step('leaving an unsaved import asks first', page, async () => {
    await page.click('.top-nav >> text=Add recipe');
    await page.click('text=Paste text');
    await page.fill('#text', 'Toast\nIngredients\n1 slice bread\nDirections\nToast it.');
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: 'Leave without saving?' }).waitFor();
    // "Keep editing" stays put.
    await page.click('.modal [data-no]');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor();
    assert.match(page.url(), /\/new$/);
    await page.goBack();
    await page.click('.modal [data-yes]');
    await page.waitForURL(/\/add$/);
    await page.getByRole('heading', { name: 'Add a recipe' }).waitFor();
  });
  await step('library search, filters and sorting', page, async () => {
    await page.click('.top-nav >> text=Recipes');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 4);
    await shot(page, '09-library');
    await page.fill('#q', 'lemons');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 1);
    await page.locator('.recipe-card', { hasText: 'Lemonade' }).waitFor();
    await page.fill('#q', 'zzzz');
    await page.getByText('No matches').waitFor();
    await page.click('#clear');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 4);
    await page.click('.chip:has-text("Favorites")');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 1);
    await page.click('.chip:has-text("Desserts")');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 1);
    await page.locator('.recipe-card', { hasText: 'Apple Pie' }).waitFor();
    await page.click('.chip:has-text("All")');
    await page.selectOption('#sort', 'az');
    await page.waitForFunction(() => document.querySelector('.recipe-card h3')?.textContent.startsWith('Aunt'));
    await page.selectOption('#sort', 'rating');
    await page.waitForFunction(() => document.querySelector('.recipe-card h3')?.textContent.includes('Chili'));
  });
  await step('list view: compact rows, A–Z letters, remembered', page, async () => {
    await page.click('.top-nav >> text=Recipes');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 4);
    await page.click('.view-toggle [data-view="list"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-row').length === 4);
    assert.equal(await page.locator('.recipe-card').count(), 0);
    await page.selectOption('#sort', 'az');
    await page.waitForFunction(() => document.querySelector('.recipe-list li.letter')?.textContent === 'A');
    const letters = await page.locator('.recipe-list li.letter').allInnerTexts();
    assert.deepEqual(letters, ['A', 'E', 'M', 'W'], `list letters: ${JSON.stringify(letters)}`);
    await page.locator('.recipe-row', { hasText: "World's Best Chili" }).locator('.stars').waitFor();
    await page.locator('.recipe-row', { hasText: "World's Best Chili" }).locator('.fav').waitFor();
    await shot(page, '09b-library-list');
    // Each row is roughly a fifth of a card's height.
    const rowH = (await page.locator('.recipe-row').first().boundingBox()).height;
    assert.ok(rowH < 90, `row height ${rowH}`);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.recipe-row').length === 4);
    assert.equal(await page.inputValue('#sort'), 'az', 'sort order remembered');
    await page.click('.recipe-row:has-text("Mom\'s Apple Pie")');
    await page.getByRole('heading', { name: "Mom's Apple Pie" }).waitFor();
    await page.goBack();
    await page.waitForFunction(() => document.querySelectorAll('.recipe-row').length === 4);
    // Names only: thinner still.
    await page.click('.view-toggle [data-view="text"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-line').length === 4);
    assert.equal(await page.locator('.recipe-row').count(), 0);
    assert.equal(await page.locator('.recipe-line img').count(), 0, 'no pictures');
    const textLetters = await page.locator('.recipe-list li.letter').allInnerTexts();
    assert.deepEqual(textLetters, ['A', 'E', 'M', 'W'], `names-only letters: ${JSON.stringify(textLetters)}`);
    const chili = page.locator('.recipe-line', { hasText: "World's Best Chili" });
    await chili.locator('.fav').waitFor();
    assert.equal((await chili.locator('.mini-rating').innerText()).trim(), '5');
    const lineH = (await page.locator('.recipe-line').first().boundingBox()).height;
    assert.ok(lineH < 48, `line height ${lineH}`);
    await shot(page, '09c-library-names');
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.recipe-line').length === 4);
    await chili.click();
    await page.getByRole('heading', { name: "World's Best Chili" }).waitFor();
    await page.goBack();
    await page.click('.view-toggle [data-view="grid"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 4);
    await page.selectOption('#sort', 'newest');
  });
  await step('category tag links filter the library', page, async () => {
    await page.click('.recipe-card:has-text("Apple Pie")');
    await page.click('.tag:has-text("Holidays")');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 1);
    await page.locator('.chip.on', { hasText: 'Holidays' }).waitFor();
  });
  await step('manage categories', page, async () => {
    await page.click('text=Categories');
    await page.getByRole('heading', { name: 'Categories' }).waitFor();
    await page.click('[aria-label="Rename Holidays"]');
    await page.fill('#prompt-input', 'Holiday Baking');
    await page.click('.modal button[type=submit]');
    await page.locator('.cat-list', { hasText: 'Holiday Baking' }).waitFor();
    await page.click('[aria-label="Delete Holiday Baking"]');
    await page.getByText('will not be deleted').waitFor();
    await page.click('.modal [data-yes]');
    await page.waitForFunction(() => !document.querySelector('.cat-list').textContent.includes('Holiday Baking'));
    await shot(page, '10-categories');
  });
  await step('account: rename, change password, backup download', page, async () => {
    await page.click('.top-nav >> text=Account');
    await page.fill('#name', 'Papa Joe');
    await page.click('#profile button[type=submit]');
    await toast(page, 'Saved');
    await page.fill('#cur', 'grillmaster');
    await page.fill('#new', 'smokehouse1');
    await page.click('#pw button[type=submit]');
    await toast(page, 'Password changed');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Download backup')]);
    const file = await download.path();
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.recipes.length, 4);
    fs.copyFileSync(file, path.join(dataDir, 'backup.json'));
    await shot(page, '11-account');
  });
  await step('log out and back in; everything is still there', page, async () => {
    await page.click('#logout');
    await page.waitForURL(/\/login/);
    await page.fill('#email', email('dad'));
    await page.fill('#password', 'smokehouse1');
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: "Papa's Recipes" }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 4);
  });
  await step('a deep link while logged out returns there after login', page, async () => {
    const id = (await page.locator('.recipe-card').first().getAttribute('href')).split('/').pop();
    await page.click('.top-nav >> text=Account');
    await page.click('#logout');
    await page.waitForURL(/\/login/);
    await page.goto(`${BASE}/#/recipe/${id}`);
    await page.waitForURL(/\/login\?next=/);
    await page.fill('#email', email('dad'));
    await page.fill('#password', 'smokehouse1');
    await page.click('button[type=submit]');
    await page.waitForURL(new RegExp(`/recipe/${id}$`));
  });
  await step('print view hides buttons', page, async () => {
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.action-row').isVisible(), false);
    await shot(page, '12-print');
    await page.emulateMedia({ media: 'screen' });
  });
  await step('delete the account (removes everything)', page, async () => {
    await deleteAccount(page, 'smokehouse1');
    await page.goto(BASE + '/#/login');
    await page.fill('#email', email('dad'));
    await page.fill('#password', 'smokehouse1');
    await page.click('button[type=submit]');
    await page.locator('.error-box').waitFor();
  });
  await page.context().close();
}

// =====================================================================
if (want(2)) {
  console.log('\nScenario 2: on a phone, scanning a recipe card');
  const iphone = devices['iPhone 13'];
  const page = await newPage('phone', { viewport: iphone.viewport, userAgent: iphone.userAgent, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await step('sign up on a phone', page, async () => {
    await page.goto(BASE + '/#/signup');
    await shot(page, '20-phone-signup');
    await page.fill('#name', 'Uncle Bob');
    await page.fill('#email', email('bob'));
    await page.fill('#password', 'bobspassword');
    await page.click('button[type=submit]');
    await page.getByText('Your recipe box is empty').waitFor();
    assert.ok(await page.locator('#tabbar').isVisible(), 'bottom tab bar visible');
    assert.equal(await page.locator('#top-nav').isVisible(), false);
    await shot(page, '21-phone-empty');
  });
  await step('choose a photo of a recipe card and read it', page, async () => {
    await page.click('.tabbar >> text=Add');
    await shot(page, '22-phone-add');
    await page.locator('input[aria-label="Choose photos"]').setInputFiles('test/fixtures/recipe-photo.jpg');
    await page.waitForURL(/\/add\/photo$/);
    await page.locator('.photo-strip .ph').waitFor();
    await shot(page, '23-phone-photo-picked');
    await page.click('#read');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 90000 });
    assert.equal(await page.inputValue('#title'), 'Chewy Oatmeal Cookies');
    const ings = (await page.inputValue('#ingredients')).split('\n');
    assert.equal(ings.length, 8, ings.join(' | '));
    assert.equal(await page.inputValue('#servings'), '24 cookies');
    await page.locator('.scan-thumbs img').waitFor();
    await shot(page, '24-phone-review-scan');
    await page.click('#use-scan');
    await page.locator('#cats .chip.on', { hasText: 'Desserts' }).waitFor(); // guessed from "Cookies"
    await page.click('#save');
    await page.getByRole('heading', { name: 'Chewy Oatmeal Cookies' }).waitFor();
    await page.getByRole('heading', { name: 'Original photo' }).waitFor();
    await shot(page, '25-phone-recipe');
  });
  await step('fill in just the ingredients, then just the steps, from photos', page, async () => {
    await page.click('.tabbar >> text=Add');
    await page.click('text=Type it in');
    await page.fill('#title', 'Two photo cookies');
    await page.locator('[data-read=ingredients]').setInputFiles('test/fixtures/recipe-photo.jpg');
    // Crop off the right edge and the bottom, keeping the ingredients.
    const corner = await page.locator('.crop-corner.br').boundingBox();
    const area = await page.locator('.crop-area').boundingBox();
    await page.mouse.move(corner.x + 22, corner.y + 22);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.7, area.y + area.height * 0.43, { steps: 5 });
    await page.mouse.up();
    await shot(page, '24a-phone-crop', false);
    await page.click('.modal [data-crop]');
    await toast(page, 'Read 8 ingredients', 60000);
    assert.equal((await page.inputValue('#ingredients')).split('\n')[0], '1 cup butter, softened');
    assert.equal(await page.inputValue('#instructions'), '');
    await page.locator('[data-read=instructions]').setInputFiles('test/fixtures/recipe-card.png');
    await page.click('.modal [data-whole]');
    await toast(page, 'Read 4 steps', 60000);
    assert.match(await page.inputValue('#instructions'), /^Preheat the oven to 350 degrees F\.\n/);
    // Text that's already there is never replaced without asking.
    await page.locator('[data-read=instructions]').setInputFiles('test/fixtures/recipe-card.png');
    await page.click('.modal [data-whole]');
    await page.getByRole('heading', { name: 'Replace the instructions?' }).waitFor({ timeout: 60000 });
    await page.click('.modal [data-a=""]');
    assert.equal((await page.inputValue('#instructions')).split('\n').length, 4);
    assert.equal(await page.locator('.scan-thumbs img').count(), 2, 'cancelled photo is not attached');
    await shot(page, '24b-phone-section-photos');
    assert.equal(await page.title(), 'New recipe · Recipe Box');
    await page.click('#cancel');
    await page.click('.modal [data-yes]');
  });
  await step('a cookbook page with two recipes asks which one', page, async () => {
    await page.click('.tabbar >> text=Add');
    await page.locator('input[aria-label="Choose photos"]').setInputFiles('test/fixtures/cookbook-page.jpg');
    await page.locator('[data-crop-page]').waitFor();
    await shot(page, '24c-phone-cookbook-photo', false);
    await page.click('#read');
    await page.getByRole('heading', { name: 'Which recipe do you want?' }).waitFor({ timeout: 90000 });
    await shot(page, '24d-phone-which-recipe', false);
    await page.click('.recipe-choices >> text=CHICKEN RICE BAKE');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor();
    assert.equal(await page.inputValue('#title'), 'CHICKEN RICE BAKE');
    assert.equal(await page.inputValue('#ingredients'), '1 can cream of chicken soup\n2 c. cooked rice\n1 c. grated Cheddar cheese');
    await page.click('#cancel');
    await page.click('.modal [data-yes]');
  });
  await step('save a handwritten card as a photo only', page, async () => {
    await page.click('.tabbar >> text=Add');
    await page.locator('input[aria-label="Choose photos"]').setInputFiles('test/fixtures/recipe-card.png');
    await page.click('#keep');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 20000 });
    await page.getByText('Your photo is saved with this recipe').waitFor();
    await page.fill('#title', "Grandma's Biscuits");
    await page.click('#save');
    await page.getByRole('heading', { name: "Grandma's Biscuits" }).waitFor();
    await page.locator('[data-scan]').click();
    await page.locator('.lightbox img').waitFor();
    await page.click('.modal [data-close]');
  });
  await step('phone library and cook mode look right', page, async () => {
    await page.click('.tabbar >> text=Recipes');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 2);
    await shot(page, '26-phone-library');
    await page.click('.view-toggle [data-view="list"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-row').length === 2);
    await shot(page, '26b-phone-library-list');
    await page.click('.view-toggle [data-view="text"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-line').length === 2);
    await shot(page, '26c-phone-library-names');
    await page.click('.view-toggle [data-view="grid"]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 2);
    await page.click('.recipe-card:has-text("Oatmeal")');
    await page.click('text=Start cooking');
    await page.getByText('Step 1 of 4').waitFor();
    await shot(page, '27-phone-cook', false);
    // Swipe left to go to the next step.
    const box = await page.locator('.cook-body').boundingBox();
    await page.dispatchEvent('.cook-mode', 'touchstart', { touches: [{ identifier: 1, clientX: box.x + 300, clientY: box.y + 100 }], changedTouches: [{ identifier: 1, clientX: box.x + 300, clientY: box.y + 100 }] }).catch(() => {});
    await page.click('[data-next]');
    await page.getByText('Step 2 of 4').waitFor();
    await page.goBack(); // phone back button closes cook mode
    await page.waitForURL(/\/recipe\/\d+$/);
    await page.waitForFunction(() => !document.querySelector('.cook-mode'));
  });
  await step('share target opens the link importer', page, async () => {
    await page.goto(`${BASE}/?title=Pancakes&text=${encodeURIComponent(`Look at this ${LIVE_RECIPE}`)}`);
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 15000 });
    await shot(page, '28-phone-share-import');
  });
  await step('restore a backup into a second account', page, async () => {
    // Leave the unsaved import without saving.
    await page.click('.tabbar >> text=Account');
    await page.click('.modal [data-yes]');
    await page.locator('#restore').setInputFiles(path.join(dataDir, 'backup.json'));
    await toast(page, 'Restored 4 recipes');
    await page.click('.tabbar >> text=Recipes');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 6);
  });
  await step("someone else's recipe link shows a not-found message", page, async () => {
    await page.goto(`${BASE}/#/recipe/1`);
    await page.getByText("We couldn’t find that page").waitFor();
  });
  await step('export everything to an Excel spreadsheet', page, async () => {
    await page.goto(BASE + '/#/account');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#excel')]);
    assert.match(download.suggestedFilename(), /^recipes-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const file = path.join(SHOTS, 'export.xlsx');
    await download.saveAs(file);
    await toast(page, 'Spreadsheet downloaded');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const names = wb.worksheets.map((w) => w.name);
    assert.equal(names[0], 'All recipes');
    assert.equal(names.length, 1 + 6, names.join(', '));
    const index = wb.getWorksheet('All recipes');
    assert.equal(index.getCell('A1').value, "Uncle Bob's Recipes");
    // Every recipe in the table links to its own tab, and every tab links back.
    const titles = [];
    for (let r = 5; r <= 10; r++) {
      const v = index.getCell(`A${r}`).value;
      assert.ok(v.hyperlink && names.includes(v.hyperlink.match(/^#'(.+)'!A1$/)[1]), `row ${r} links to a tab`);
      titles.push(v.text);
    }
    assert.ok(titles.includes('Chewy Oatmeal Cookies') && titles.includes("World's Best Chili"), titles.join(', '));
    assert.ok(index.autoFilter, 'header row has filters');
    const cookies = wb.getWorksheet(index.getCell(`A${5 + titles.indexOf('Chewy Oatmeal Cookies')}`).value.hyperlink.match(/^#'(.+)'!A1$/)[1]);
    assert.equal(cookies.getCell('A1').value.hyperlink, "#'All recipes'!A1");
    const text = [];
    cookies.eachRow((row) => row.eachCell((c) => text.push(typeof c.value === 'object' && c.value ? c.value.text || '' : String(c.value ?? ''))));
    const all = text.join('\n');
    for (const want of ['Ingredients', 'Instructions', '1 cup butter, softened', 'Preheat the oven to 350 degrees F.', 'Original photo', 'Desserts']) {
      assert.ok(all.includes(want), `cookie tab has "${want}"`);
    }
    // Pictures are embedded: the scanned card on the cookie tab, the photo on the chili tab.
    assert.ok(cookies.getImages().length >= 1, 'scan embedded');
    const pancakes = wb.getWorksheet(names.find((n) => /pancake/i.test(n)));
    assert.ok(pancakes.getImages().length >= 1, 'pancake photo embedded');
    // A picture that only exists as a web link is linked instead.
    const chili = wb.getWorksheet(names.find((n) => n.startsWith('World')));
    assert.ok(chili.getImages().length === 0 && JSON.stringify(chili.getSheetValues()).includes('Open picture'), 'chili picture linked');
    const chiliText = [];
    chili.eachRow((row) => row.eachCell((c) => chiliText.push(String(c.value?.text ?? c.value ?? ''))));
    assert.ok(chiliText.join('\n').includes('Kids loved it'), 'cooking journal included');
  });
  await step('delete the phone account', page, () => deleteAccount(page, 'bobspassword'));
  await page.context().close();
}

// =====================================================================
if (want(4)) {
  console.log('\nScenario 4: sharing a recipe with family');
  const dad = await newPage('sharer');
  const kid = await newPage('receiver', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  let link = '';
  let dadRecipeUrl = '';
  await step('dad saves a recipe and makes a share link (with notes)', dad, async () => {
    await dad.goto(BASE + '/#/signup');
    await dad.fill('#name', 'Grandpa Joe');
    await dad.fill('#email', email('grandpa'));
    await dad.fill('#password', 'sharepass1');
    await dad.click('button[type=submit]');
    await dad.getByText('Your recipe box is empty').waitFor();
    await dad.goto(BASE + '/#/add/link');
    await dad.fill('#url', LIVE_RECIPE);
    await dad.click('button[type=submit]');
    await dad.getByRole('heading', { name: 'Check your recipe' }).waitFor({ timeout: 40000 });
    await dad.click('#save');
    await dad.waitForURL(/\/recipe\/\d+$/, { timeout: 40000 });
    dadRecipeUrl = dad.url();
    await dad.fill('#notes', 'Add a pinch of cinnamon to the batter.');
    await dad.locator('#note-state', { hasText: 'Saved' }).waitFor({ timeout: 10000 });
    await dad.locator('#stars button').nth(4).click();
    await toast(dad, 'Rated 5 stars');
    await dad.click('#share-link');
    await dad.locator('#share-make').waitFor();
    await dad.check('#share-notes');
    await dad.click('#share-make');
    link = await dad.locator('#share-url').inputValue();
    assert.match(link, /#\/s\/[0-9a-f-]{36}$/);
    await shot(dad, '40-share-dialog', false);
    await dad.click('.modal [data-close]');
  });
  await step('someone without an account opens the link and sees the recipe', kid, async () => {
    await kid.goto(link.replace(/^.*#/, BASE + '/#'));
    await kid.getByText('Grandpa Joe shared this recipe with you').waitFor({ timeout: 15000 });
    await kid.getByRole('heading', { name: /pancake/i }).waitFor();
    await kid.locator('.ing-list', { hasText: 'flour' }).waitFor();
    await kid.getByText('Add a pinch of cinnamon').waitFor();
    // The picture is visible to them.
    await kid.waitForFunction(() => document.querySelector('.recipe-hero img')?.naturalWidth > 0, null, { timeout: 15000 });
    assert.equal(await kid.locator('#tabbar').isVisible(), false);
    await shot(kid, '41-shared-logged-out');
  });
  await step('they sign up from the link and save their own copy', kid, async () => {
    await kid.click('text=Save it: create a free account');
    await kid.fill('#name', 'Nolan');
    await kid.fill('#email', email('kid'));
    await kid.fill('#password', 'kidpass123');
    await kid.click('button[type=submit]');
    await kid.locator('#save').waitFor({ timeout: 15000 }); // back on the shared recipe
    await kid.click('#save');
    await kid.waitForURL(/\/recipe\/\d+$/, { timeout: 30000 });
    await toast(kid, 'Saved to your recipe box');
    assert.match(await kid.inputValue('#notes'), /Notes from Grandpa Joe:\nAdd a pinch of cinnamon/);
    // Their copy has its own picture and starts unrated.
    assert.match(await kid.locator('.recipe-hero img').getAttribute('src'), /\/sign\/photos\//);
    assert.equal(await kid.locator('#stars [aria-checked="true"], #stars .on').count(), 0);
    // Changing the copy doesn't change Grandpa's recipe.
    await kid.fill('#notes', 'Mine now.');
    await kid.locator('#note-state', { hasText: 'Saved' }).waitFor({ timeout: 10000 });
    await shot(kid, '42-shared-saved');
  });
  await step("the receiver can't open the sharer's recipe directly", kid, async () => {
    const dadId = dadRecipeUrl.split('/').pop();
    await kid.goto(`${BASE}/#/recipe/${dadId}`);
    await kid.getByText("We couldn’t find that page").waitFor();
  });
  await step('sharer opening their own link sees "Open in my recipes"; notes untouched', dad, async () => {
    await dad.goto(link.replace(/^.*#/, BASE + '/#'));
    await dad.getByText('This is how your shared recipe looks to others').waitFor({ timeout: 15000 });
    await dad.click('text=Open in my recipes');
    await dad.waitForURL(/\/recipe\/\d+$/);
    assert.equal(await dad.inputValue('#notes'), 'Add a pinch of cinnamon to the batter.');
  });
  await step('stop sharing turns the link off', dad, async () => {
    await dad.click('#share-link');
    await dad.click('#share-stop');
    await dad.click('.modal [data-yes]');
    await toast(dad, 'Sharing stopped');
    await kid.goto(link.replace(/^.*#/, BASE + '/#'));
    await kid.getByText('This share link no longer works').waitFor({ timeout: 15000 });
    // A made-up link doesn't work either.
    await kid.goto(`${BASE}/#/s/00000000-0000-4000-8000-000000000000`);
    await kid.getByText('This share link no longer works').waitFor({ timeout: 15000 });
  });
  await step('share links and recipes are not readable without the link', kid, async () => {
    const KEY = 'sb_publishable_YZeko-X8eAsIEa8NVifgFQ_ggt9rAbr';
    const H = { apikey: KEY };
    const shares = await fetch('https://nlaqojnjghyorpvebndb.supabase.co/rest/v1/recipe_shares?select=*', { headers: H });
    assert.ok(shares.status === 401 || shares.status === 403 || (await shares.json()).length === 0, 'anon cannot list share links');
    const recipes = await fetch('https://nlaqojnjghyorpvebndb.supabase.co/rest/v1/recipes?select=title', { headers: H });
    assert.ok(recipes.status === 401 || recipes.status === 403 || (await recipes.json()).length === 0, 'anon cannot list recipes');
  });
  await step('clean up both sharing accounts', dad, async () => {
    await deleteAccount(dad, 'sharepass1');
    await deleteAccount(kid, 'kidpass123');
  });
  await dad.context().close();
  await kid.context().close();
}

// =====================================================================
if (want(5)) {
  console.log('\nScenario 5: family & friends see each other\'s recipes');
  const dad = await newPage('fam-dad');
  const me = await newPage('fam-me', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const stranger = await newPage('fam-stranger');
  const signup = async (page, name, who, pw) => {
    await page.goto(BASE + '/#/signup');
    await page.fill('#name', name);
    await page.fill('#email', email(who));
    await page.fill('#password', pw);
    await page.click('button[type=submit]');
    await page.getByText('Your recipe box is empty').waitFor();
  };
  let dadId = '';
  let photoPath = '';
  await step('dad saves a recipe with a photo and a private note', dad, async () => {
    await signup(dad, 'Big Al', 'famdad', 'famdadpass1');
    await dad.goto(BASE + '/#/add/manual');
    await dad.fill('#title', 'Smoked Brisket');
    await dad.locator('#img-file').setInputFiles('test/fixtures/recipe-photo.jpg');
    await dad.waitForFunction(() => document.querySelector('.editor-image img'), null, { timeout: 20000 });
    await dad.fill('#ingredients', '1 brisket\n2 tablespoons salt\n2 tablespoons pepper');
    await dad.fill('#instructions', 'Rub it.\nSmoke at 250°F for 12 hours.');
    await dad.click('#cats .chip:has-text("Grilling")');
    await dad.click('#save');
    await dad.getByRole('heading', { name: 'Smoked Brisket' }).waitFor();
    await dad.fill('#notes', 'SECRET: the trick is the coffee rub.');
    await dad.locator('#note-state', { hasText: 'Saved' }).waitFor({ timeout: 10000 });
    for (const [title, cats] of [['Peach Cobbler', ['Desserts', 'Grilling']], ['Plain Rice', []]]) {
      await dad.goto(BASE + '/#/add/manual');
      await dad.fill('#title', title);
      await dad.fill('#ingredients', '1 cup something');
      for (const c of cats) await dad.click(`#cats .chip:has-text("${c}")`);
      await dad.click('#save');
      await dad.getByRole('heading', { name: title }).waitFor();
    }
  });
  await step('adding checks the email and does not reveal who has an account', dad, async () => {
    await dad.click('text=All recipes');
    await dad.click('text=Family & friends');
    await dad.getByRole('heading', { name: 'Family & friends', exact: true }).waitFor();
    await dad.fill('#friend-email', 'not-an-email');
    await dad.click('#add-form button[type=submit]');
    await dad.locator('.error-box', { hasText: 'valid email' }).waitFor();
    await dad.fill('#friend-email', email('famdad'));
    await dad.click('#add-form button[type=submit]');
    await dad.locator('.error-box', { hasText: 'your own email' }).waitFor();
    // The son hasn't signed up yet: it simply waits.
    await dad.fill('#friend-email', email('famme').toUpperCase());
    await dad.click('#add-form button[type=submit]');
    await dad.locator('.people', { hasText: email('famme') }).waitFor();
    await dad.getByRole('heading', { name: 'Waiting for them to add you back' }).waitFor();
    await shot(dad, '50-family-waiting');
  });
  await step('son signs up later, sees "Added you" and adds dad back', me, async () => {
    await signup(me, 'Nolan', 'famme', 'fammepass1');
    await me.locator('#family-link .badge', { hasText: '1' }).waitFor({ timeout: 15000 });
    await me.click('#family-link');
    await me.getByRole('heading', { name: 'Added you' }).waitFor();
    await me.locator('.person', { hasText: 'Big Al' }).waitFor();
    await shot(me, '51-family-added-you');
    await me.click('[data-add]');
    await toast(me, 'You can now see each other');
    await me.locator('.person', { hasText: '3 recipes' }).waitFor();
    await shot(me, '52-family-friends');
  });
  await step("son filters and sorts dad's recipes by category", me, async () => {
    await me.click('text=See recipes');
    await me.getByRole('heading', { name: "Big's Recipes" }).waitFor();
    const cards = () => me.locator('.recipe-card h3').allInnerTexts();
    assert.deepEqual((await me.locator('#chips .chip').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()),
      ['All', 'Desserts 1', 'Grilling 2', 'No category 1']);
    await me.click('#chips .chip:has-text("Grilling")');
    assert.deepEqual((await cards()).sort(), ['Peach Cobbler', 'Smoked Brisket']);
    // The filter is still on after opening a recipe and coming back.
    await me.click('.recipe-card:has-text("Peach Cobbler")');
    await me.getByRole('heading', { name: 'Peach Cobbler' }).waitFor();
    await me.goBack();
    await me.locator('#chips .chip.on', { hasText: 'Grilling' }).waitFor();
    assert.equal((await cards()).length, 2);
    await me.fill('#q', 'zzzz');
    await me.click('#clear');
    assert.equal((await cards()).length, 3);
    await me.selectOption('#sort', 'category');
    const groups = await me.locator('.cat-group').evaluateAll((els) => els.map((el) => [el.querySelector('h2').firstChild.textContent.trim(), ...[...el.querySelectorAll('h3')].map((h) => h.textContent)]));
    assert.deepEqual(groups, [['Desserts', 'Peach Cobbler'], ['Grilling', 'Peach Cobbler', 'Smoked Brisket'], ['No category', 'Plain Rice']]);
    await me.click('.view-toggle [data-view="list"]');
    await shot(me, '52b-family-by-category');
    await me.click('.view-toggle [data-view="grid"]');
    await me.selectOption('#sort', 'newest');
  });
  await step("son browses dad's recipes: photo yes, private notes no", me, async () => {
    dadId = me.url().split('/').pop();
    await me.fill('#q', 'brisket');
    await me.click('.recipe-card:has-text("Smoked Brisket")');
    await me.getByRole('heading', { name: 'Smoked Brisket' }).waitFor();
    await me.waitForFunction(() => document.querySelector('.recipe-hero img')?.naturalWidth > 0, null, { timeout: 15000 });
    const src = await me.locator('.recipe-hero img').getAttribute('src');
    photoPath = decodeURIComponent(src.match(/\/sign\/photos\/([^?]+)/)[1]);
    assert.ok(!(await me.content()).includes('coffee rub'), 'private notes are not shown');
    await me.getByText('Grilling').first().waitFor();
    await shot(me, '53-family-recipe');
  });
  await step("son saves a copy of dad's recipe", me, async () => {
    await me.click('#save');
    await me.waitForURL(/\/recipe\/\d+$/, { timeout: 30000 });
    await toast(me, 'Saved to your recipe box');
    await me.getByRole('heading', { name: 'Smoked Brisket' }).waitFor();
    assert.equal(await me.inputValue('#notes'), '');
    assert.match(await me.locator('.recipe-hero img').getAttribute('src'), /\/sign\/photos\//);
  });
  await step("a stranger can't see dad's recipes or photos, even after adding him", stranger, async () => {
    await signup(stranger, 'Stranger', 'famstranger', 'strangerpass1');
    await stranger.goto(`${BASE}/#/family/${dadId}`);
    await stranger.getByText("after you've both added each other").waitFor();
    await stranger.goto(BASE + '/#/family');
    await stranger.fill('#friend-email', email('famdad'));
    await stranger.click('#add-form button[type=submit]');
    await stranger.getByRole('heading', { name: 'Waiting for them to add you back' }).waitFor();
    await stranger.goto(`${BASE}/#/family/${dadId}`);
    await stranger.getByText("after you've both added each other").waitFor();
    const leak = await stranger.evaluate(async (path) => {
      const { sb } = await import('./js/backend.js');
      const signed = await sb.storage.from('photos').createSignedUrl(path, 60);
      const listed = await sb.storage.from('photos').list(path.split('/')[0]);
      const helper = await sb.rpc('are_friends', { a: crypto.randomUUID(), b: crypto.randomUUID() });
      const one = await sb.rpc('friend_recipe', { friend: path.split('/')[0], recipe: 1 });
      return { signed: Boolean(signed.data?.signedUrl), listed: (listed.data || []).length, helper: !helper.error, one: one.data };
    }, photoPath);
    assert.deepEqual(leak, { signed: false, listed: 0, helper: false, one: null });
  });
  await step('dad sees the stranger under "Added you" but shares nothing unless he adds back', dad, async () => {
    await dad.reload();
    await dad.locator('.person', { hasText: 'Stranger' }).waitFor();
    // The son is a friend (his box has the 1 copy he saved); the stranger is only a request.
    await dad.locator('.person', { hasText: 'Nolan' }).filter({ hasText: '1 recipe' }).waitFor();
    assert.equal(await dad.locator('.person', { hasText: 'Stranger' }).locator('[data-add]').count(), 1);
  });
  await step('removing ends access both ways', dad, async () => {
    await dad.click(`[aria-label="Remove Nolan"]`);
    await dad.click('.modal [data-yes]');
    await toast(dad, 'Removed');
    await me.goto(`${BASE}/#/family/${dadId}`);
    await me.getByText("after you've both added each other").waitFor();
    await me.goto(BASE + '/#/family');
    await me.getByRole('heading', { name: 'Waiting for them to add you back' }).waitFor();
  });
  await step('clean up the family test accounts', dad, async () => {
    await deleteAccount(dad, 'famdadpass1');
    await deleteAccount(me, 'fammepass1');
    await deleteAccount(stranger, 'strangerpass1');
  });
  for (const p of [dad, me, stranger]) await p.context().close();
}

// =====================================================================
if (want(6)) {
  console.log('\nScenario 6: importing a downloaded Google Drive folder');
  const page = await newPage('importer');
  await step('import a zip of Google Docs plus a Word file', page, async () => {
    await page.goto(BASE + '/#/signup');
    await page.fill('#name', 'Importer');
    await page.fill('#email', email('importer'));
    await page.fill('#password', 'importpass1');
    await page.click('button[type=submit]');
    await page.getByText('Your recipe box is empty').waitFor();
    await page.click('.top-nav >> text=Add recipe');
    await page.click('text=Import files');
    await page.getByRole('heading', { name: 'Import files' }).waitFor();
    await shot(page, '60-import-pick');
    await page.locator('#files').setInputFiles(['test/fixtures/google-drive-export.zip', 'test/fixtures/Chocolate Chip Cookies.docx']);
    await page.getByRole('heading', { name: 'Check your recipes' }).waitFor({ timeout: 60000 });
    const titles = await page.locator('.import-item summary strong').allInnerTexts();
    assert.deepEqual(titles, ['Banana Bread', 'Chocolate Chip Cookies', "Grandma's Lasagna", 'Scribbles', 'Sweet Iced Tea']);
    const item = (t) => page.locator('.import-item', { hasText: t });
    await item("Grandma's Lasagna").getByText('5 ingredients · 4 steps').waitFor();
    assert.equal(await item("Grandma's Lasagna").locator('img.mini').count(), 1, 'picture found in the document');
    await item('Banana Bread').getByText('7 ingredients · 3 steps').waitFor();
    await item('Sweet Iced Tea').getByText('3 ingredients · 2 steps').waitFor();
    await item('Scribbles').getByText('no ingredients found').waitFor();
    // The broken PDF is listed as skipped; Word's temporary file is ignored.
    await page.locator('.skipped summary', { hasText: '1 file skipped' }).waitFor();
    assert.ok((await page.locator('.skipped').textContent()).includes("Old scan.pdf: couldn't open this PDF"));
    // Preview one.
    await item('Banana Bread').locator('summary .t').click();
    await item('Banana Bread').getByText('For the topping').waitFor();
    await page.selectOption('#cat', { label: 'Main Dishes' });
    await shot(page, '61-import-review');
    await page.click('#go');
    await page.getByRole('heading', { name: 'All done!' }).waitFor({ timeout: 90000 });
    await page.getByText('5 recipes were added').waitFor();
    await shot(page, '62-import-done');
  });
  await step('imported recipes look right', page, async () => {
    await page.click('text=See my recipes');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 5);
    await page.click('.recipe-card:has-text("Lasagna")');
    await page.getByRole('heading', { name: "Grandma's Lasagna" }).waitFor();
    await page.locator('.ing-list', { hasText: '15 oz ricotta cheese' }).waitFor();
    await page.locator('.step-list', { hasText: 'Bake at 375°F for 45 minutes.' }).waitFor();
    await page.locator('.fact', { hasText: '8' }).waitFor();
    await page.locator('.tag', { hasText: 'Main Dishes' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.recipe-hero img')?.naturalWidth > 0, null, { timeout: 15000 });
    assert.match(await page.locator('.recipe-hero img').getAttribute('src'), /\/sign\/photos\//);
    await page.click('text=All recipes');
    await page.click('.recipe-card:has-text("Scribbles")');
    assert.match(await page.inputValue('#notes'), /Full text of the original document:[\s\S]*Aunt Linda/);
  });
  await step('importing the same folder again skips what is already saved', page, async () => {
    await page.goto(BASE + '/#/add/files');
    await page.locator('#files').setInputFiles('test/fixtures/google-drive-export.zip');
    await page.getByRole('heading', { name: 'Check your recipes' }).waitFor({ timeout: 60000 });
    assert.equal(await page.locator('.dup').count(), 4);
    assert.equal(await page.locator('input[data-i]:checked').count(), 0);
    assert.ok(await page.locator('#go').isDisabled());
    // Leaving with nothing selected doesn't ask.
    await page.click('#cancel');
    await page.getByRole('heading', { name: 'Add a recipe' }).waitFor();
  });
  await step('import a PDF cookbook and a scanned PDF', page, async () => {
    await page.goto(BASE + '/#/add/files');
    await page.locator('#files').setInputFiles(['test/fixtures/cookbook.pdf', 'test/fixtures/scanned.pdf']);
    await page.getByRole('heading', { name: 'Check your recipes' }).waitFor({ timeout: 120000 });
    assert.deepEqual(await page.locator('.import-item summary strong').allInnerTexts(), ['BUTTERMILK CAKE', 'CHICKEN RICE BAKE', 'Chocolate Pudding', 'Green Bean Salad', 'Lemon Chicken']);
    const item = (t) => page.locator('.import-item', { hasText: t });
    await item('Lemon Chicken').getByText('4 ingredients · 3 steps').waitFor();
    await item('CHICKEN RICE BAKE').getByText('3 ingredients').waitFor();
    await shot(page, '66-import-pdf');
    await page.click('#go');
    await page.getByRole('heading', { name: 'All done!' }).waitFor({ timeout: 60000 });
    await page.goto(BASE + '/#/');
    await page.click('.recipe-card:has-text("CHICKEN RICE BAKE")');
    await page.waitForFunction(() => document.querySelector('.scan-thumbs img')?.naturalWidth > 0, null, { timeout: 15000 });
  });
  await step('clean up the import test account', page, () => deleteAccount(page, 'importpass1'));
  await page.context().close();
}

// =====================================================================
if (want(3)) {
  console.log('\nScenario 3: tablet and edge cases');
  const page = await newPage('tablet', { viewport: { width: 820, height: 1180 } });
  await step('tablet layout signup + blocked site message', page, async () => {
    await page.goto(BASE + '/#/signup');
    await page.fill('#name', 'Tab');
    await page.fill('#email', email('tab'));
    await page.fill('#password', 'tabletpass');
    await page.click('button[type=submit]');
    await page.getByText('Your recipe box is empty').waitFor();
    await page.goto(BASE + '/#/add/link');
    await page.fill('#url', 'https://www.bbcgoodfood.com/recipes/this-recipe-does-not-exist-rb-test');
    await page.click('button[type=submit]');
    await page.locator('.error-box', { hasText: 'error (404)' }).waitFor({ timeout: 40000 });
    await page.locator('.error-box >> text=Paste text instead').waitFor();
    await shot(page, '30-tablet-link-error');
  });
  await step('session expiry sends you to login', page, async () => {
    // Like coming back after the sign-in has expired: no saved session in the browser.
    await page.goto('about:blank');
    await page.goto(BASE + '/');
    await page.evaluate(() => localStorage.clear());
    await page.goto('about:blank');
    await page.goto(BASE + '/#/shopping');
    await page.waitForURL(/\/login/);
    await page.locator('#email').waitFor();
  });
  await step('wrong password cannot delete; right one does', page, async () => {
    await page.fill('#email', email('tab'));
    await page.fill('#password', 'tabletpass');
    await page.click('button[type=submit]');
    // Signing in returns to the page that was asked for.
    await page.getByRole('heading', { name: 'Shopping list' }).waitFor();
    await page.goto(BASE + '/#/account');
    await page.click('#delete');
    await page.fill('#del-pw', 'not-my-password');
    await page.click('.modal button[type=submit]');
    await page.locator('.modal .error-box').waitFor();
    await page.click('.modal [data-close]');
    await deleteAccount(page, 'tabletpass');
  });
  await page.context().close();
}

// =====================================================================
async function signUp(page, name, who, password) {
  await page.goto(BASE + '/#/signup');
  await page.fill('#name', name);
  await page.fill('#email', email(who));
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.getByText('Your recipe box is empty').waitFor();
}
const typeIn = async (page, r) => {
  await page.goto(BASE + '/#/add/manual');
  await page.fill('#title', r.title);
  for (const f of ['servings', 'ingredients', 'instructions']) if (r[f]) await page.fill(`#${f}`, r[f]);
  await page.click('#save');
  await page.getByRole('heading', { name: r.title, exact: true }).waitFor();
};

if (want(7)) {
  console.log('\nScenario 7: Grandma has a box of handwritten cards');
  const page = await newPage('cards', { ...devices['iPhone 13'] });
  const card = (name) => ({ name, mimeType: 'image/jpeg', buffer: fs.readFileSync('test/fixtures/recipe-photo.jpg') });
  await step('add a stack of cards: names, a back side, auto category', page, async () => {
    await signUp(page, 'Grandma', 'grandma', 'cardspass1');
    await page.click('.tabbar >> text=Add');
    await page.click('text=Add a stack of cards');
    await page.locator('[aria-label="Choose card photos"]').setInputFiles([card('1.jpg'), card('2.jpg'), card('3.jpg'), card('4.jpg')]);
    await page.waitForFunction(() => document.querySelectorAll('.stack-item').length === 4);
    await page.fill('[data-name="0"]', 'Apple Pie');
    await page.check('[data-back="1"]');
    await page.fill('[data-name="2"]', 'Beef Stew');
    await page.locator('#cards-save', { hasText: 'Save 3 recipes' }).waitFor();
    assert.equal(await page.inputValue('[data-name="0"]'), 'Apple Pie', 'names survive marking a back side');
    await shot(page, '70-card-stack');
    await page.click('#cards-save');
    await page.getByText('1 card without a name').waitFor();
    await page.click('.modal [data-yes]');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 3, null, { timeout: 40000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.recipe-card img')].filter((i) => i.naturalWidth > 0).length > 0, null, { timeout: 15000 });
    await shot(page, '71-cards-library', false);
    await page.click('#chips .chip:has-text("Desserts")');
    await page.waitForFunction(() => document.querySelectorAll('.recipe-card').length === 1);
    await page.click('.recipe-card:has-text("Apple Pie")');
    await page.waitForFunction(() => document.querySelectorAll('[data-scan]').length === 2);
  });
  await step('a photo-only recipe can be read and cooked from its photo', page, async () => {
    await page.waitForFunction(() => document.querySelector('.card-photo')?.naturalWidth > 0, null, { timeout: 15000 });
    await page.click('text=Start cooking');
    await page.locator('.cook-mode .card-photo').first().waitFor();
    await shot(page, '72-cook-from-photo', false);
    await page.locator('.cook-mode [data-close]').first().click();
  });
  await step('type it in later with the photo on screen; add and remove photos', page, async () => {
    await page.click('.action-row >> text=Edit');
    await page.locator('#typing-photo img').first().waitFor();
    await page.locator('#ingredients').click();
    await page.waitForTimeout(500);
    await page.keyboard.type('6 apples');
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => document.querySelector('#ingredients').getBoundingClientRect().top >= document.querySelector('#typing-photo').getBoundingClientRect().bottom - 2), 'the line being typed is not behind the photo');
    assert.ok(await page.evaluate(() => { const r = document.querySelector('#typing-photo').getBoundingClientRect(); return r.bottom > 60 && r.top < 80; }), 'photo stays in view while typing');
    await shot(page, '73-type-with-photo', false);
    await page.locator('#add-scan').setInputFiles('test/fixtures/recipe-card.png');
    await page.waitForFunction(() => document.querySelectorAll('[data-scan]').length === 3, null, { timeout: 20000 });
    await page.click('[data-rm-scan="1"]');
    await page.click('.modal [data-yes]');
    await page.waitForFunction(() => document.querySelectorAll('#scans [data-scan]').length === 2);
    await page.click('#use-scan');
    await page.click('#save');
    await page.locator('.ing-list', { hasText: '6 apples' }).waitFor();
    assert.equal(await page.locator('[data-scan]').count(), 2);
  });
  await step('removing the picture keeps the scanned photo it came from', page, async () => {
    await page.click('.action-row >> text=Edit');
    await page.click('#img-remove');
    await page.click('#save');
    await toast(page, 'Changes saved');
    await page.locator('.scan-thumbs img').first().waitFor();
    await page.waitForTimeout(1500);
    const ok = await page.evaluate(async () => {
      const urls = [...document.querySelectorAll('.scan-thumbs img')].map((i) => i.src);
      return Promise.all(urls.map(async (u) => (await fetch(`${u}&again=${Date.now()}`, { cache: 'no-store' })).ok));
    });
    assert.deepEqual(ok, [true, true]);
  });
  await step('clean up the cards account', page, () => deleteAccount(page, 'cardspass1'));
  await page.context().close();
}

if (want(8)) {
  console.log('\nScenario 8: Someone who always tweaks recipes');
  const page = await newPage('tweaker');
  await step('scale to any number of servings, conversions included', page, async () => {
    await signUp(page, 'Tess', 'tweaker', 'tweakpass1');
    await typeIn(page, { title: 'Weeknight Curry', servings: 'Serves 4-6', ingredients: '1 cup (240 ml) coconut milk\n1,000 g chicken\nabout 2 cups rice\n1 (14 oz) can tomatoes\nsalt', instructions: 'Cook the rice.\nCook the chicken in 1 cup coconut milk.\nServe.' });
    await page.click('.scaler [data-f="2"]');
    assert.deepEqual(await page.locator('.ing-list li').allInnerTexts(), ['2 cups (480 ml) coconut milk', '2000 g chicken', 'about 4 cups rice', '2 (14 oz) can tomatoes', 'salt']);
    await page.locator('.fact', { hasText: 'Serves 8–12' }).waitFor();
    await page.getByText('Amounts written inside the steps').waitFor();
    await page.click('.scaler [data-f="other"]');
    await page.fill('#prompt-input', '10');
    await page.click('.modal button[type=submit]');
    await page.locator('.ing-list', { hasText: '2 1/2 cups (600 ml) coconut milk' }).waitFor();
    await shot(page, '80-custom-scale');
    await page.click('.scaler [data-f="1"]');
  });
  await step('ticks do not jump to other lines after an edit', page, async () => {
    await page.locator('.ing-list input').nth(1).check();
    await page.reload();
    await page.locator('.ing-list input').nth(1).waitFor();
    assert.equal(await page.locator('.ing-list input:checked').count(), 1, 'kept on reload');
    await page.click('.action-row >> text=Edit');
    await page.fill('#ingredients', '2 tbsp curry paste\n1 cup (240 ml) coconut milk\n800 g chicken\nabout 2 cups rice\n1 (14 oz) can tomatoes\nsalt');
    await page.click('#save');
    await page.locator('.ing-list', { hasText: 'curry paste' }).waitFor();
    assert.equal(await page.locator('.ing-list input:checked').count(), 0);
  });
  await step('see exactly what changed, restore, and undo the restore', page, async () => {
    await page.click('.tweak-note >> text=View');
    assert.deepEqual(await page.locator('.changes li').evaluateAll((l) => l.map((x) => `${x.className} ${x.lastChild.textContent}`)),
      ['added 2 tbsp curry paste', 'removed 1,000 g chicken', 'added 800 g chicken']);
    await shot(page, '81-what-changed', false);
    await page.click('.modal [data-restore]');
    await page.click('.modal-backdrop:last-child [data-yes]');
    await page.locator('.ing-list', { hasText: '1,000 g chicken' }).waitFor();
    await page.locator('.toast button', { hasText: 'Undo' }).click();
    await page.locator('.ing-list', { hasText: '800 g chicken' }).waitFor();
    await page.reload();
    await page.locator('.ing-list', { hasText: 'curry paste' }).waitFor();
  });
  await step('clean up the tweaker account', page, () => deleteAccount(page, 'tweakpass1'));
  await page.context().close();
}

if (want(9)) {
  console.log('\nScenario 9: Someone who only uses recipes from the internet, and shops from their phone');
  const page = await newPage('online', { ...devices['iPhone 13'] });
  await step('a copied web page keeps its name, link and category', page, async () => {
    await signUp(page, 'Olive', 'online', 'onlinepass1');
    await page.goto(BASE + '/#/add/text?from=' + encodeURIComponent('https://www.example.com/creamy-tomato-soup/?utm_source=x'));
    await page.locator('#text').waitFor();
    await page.evaluate(() => {
      const el = document.querySelector('#text');
      const text = 'Menu\nHome\nSign in\nCreamy Tomato Soup\nI love soup because my story is very long.\nIngredients\n1½\ncups tomatoes\n2 tbsp cream\nCook Mode\nDirections\n1\nWarm the tomatoes in a pot.\n2\nStir in the cream and serve.\nNutrition Facts\n200 calories';
      const data = new DataTransfer();
      data.setData('text/html', '<nav>Menu</nav><h1>Creamy Tomato Soup</h1><p>x</p>');
      data.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
      el.value = text;
    });
    await page.click('button[type=submit]');
    await page.getByRole('heading', { name: 'Check your recipe' }).waitFor();
    assert.equal(await page.inputValue('#title'), 'Creamy Tomato Soup');
    assert.equal(await page.inputValue('#ingredients'), '1 1/2 cups tomatoes\n2 tbsp cream');
    assert.equal(await page.inputValue('#instructions'), 'Warm the tomatoes in a pot.\nStir in the cream and serve.');
    assert.match(await page.inputValue('#source'), /creamy-tomato-soup/);
    assert.match(await page.locator('#cats .chip.on').innerText(), /Soups/);
    await page.click('#save');
    await toast(page, 'Recipe saved');
  });
  await step('saving the same page again says you already have it', page, async () => {
    await page.goto(BASE + '/#/add/text?from=' + encodeURIComponent('http://example.com/creamy-tomato-soup'));
    await page.fill('#text', 'Another name\nIngredients\n1 egg\n2 cups milk\nDirections\nMix it all together well.');
    await page.click('button[type=submit]');
    await page.locator('#have-it', { hasText: 'You already have Creamy Tomato Soup' }).waitFor();
    await shot(page, '90-already-have-it', false);
    await page.click('#cancel');
    await page.click('.modal [data-yes]');
  });
  await step('search ignores accents and finds categories; "No category" lists the rest', page, async () => {
    await typeIn(page, { title: 'Jalapeño Crème', ingredients: '1 jalapeño' });
    await page.goto(BASE + '/#/');
    const shown = (n) => page.waitForFunction((k) => document.querySelectorAll('.recipe-card').length === k, n);
    await shown(2);
    await page.fill('#q', 'jalapeno creme');
    await shown(1);
    await page.fill('#q', 'stews');
    await page.locator('.recipe-card', { hasText: 'Tomato Soup' }).waitFor();
    await page.fill('#q', '');
    await shown(2);
    await page.click('#chips .chip:has-text("No category")');
    await shown(1);
    await page.locator('.recipe-card', { hasText: 'Jalapeño' }).waitFor();
  });
  await step('shopping: "2 onions, diced" is one thing; quick ticking works', page, async () => {
    await page.goto(BASE + '/#/shopping');
    for (const t of ['2 onions, diced', 'milk, eggs, bread']) {
      const n = await page.locator('.shop-list li').count();
      await page.fill('#new', t);
      await page.click('#add button');
      await page.waitForFunction((k) => document.querySelectorAll('.shop-list li').length > k, n);
    }
    assert.deepEqual(await page.locator('.shop-list .t').allInnerTexts(), ['2 onions, diced', 'milk', 'eggs', 'bread']);
    await page.evaluate(() => { for (const t of ['milk', 'eggs', '2 onions, diced']) [...document.querySelectorAll('.shop-list label')].find((l) => l.textContent.includes(t)).click(); });
    await page.locator('.shop-group', { hasText: 'In the cart (3)' }).waitFor();
    await page.waitForTimeout(1500);
    await page.reload();
    await page.locator('.shop-group', { hasText: 'In the cart (3)' }).waitFor();
    // Clearing right after a tick includes that tick.
    await page.evaluate(() => { document.querySelector('.shop-list input').click(); document.querySelector('#clear-done').click(); });
    await page.getByText('Your list is empty').waitFor();
  });
  await step('clean up the online account', page, () => deleteAccount(page, 'onlinepass1'));
  await page.context().close();
}

if (want(10)) {
  console.log('\nScenario 10: Planning a week, shopping for it, and cooking with timers');
  const page = await newPage('planner', { ...devices['iPhone 13'] });
  // At first, act as if the meal_plan table isn't in the database: the plan is kept on the device.
  await page.route('**/rest/v1/meal_plan*', (route) => (route.request().method() === 'OPTIONS' ? route.continue()
    : route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: 'no table' }) })));
  await step('plan meals: from a recipe, by search, and in words', page, async () => {
    await signUp(page, 'Polly', 'planner', 'plannerpass1');
    await typeIn(page, { title: 'Pancakes', servings: '4', ingredients: '2 cups flour\n2 eggs\n1 cup milk', instructions: 'Mix.\nFry for 2 to 3 minutes per side.\nRest 1 hour.' });
    await typeIn(page, { title: 'Banana Bread', ingredients: '1 1/2 cups flour\n1 large egg, beaten\n3 bananas', instructions: 'Bake for 50 minutes.' });
    await page.click('#plan');
    await page.selectOption('#plan-amount', '2');
    await shot(page, '100-plan-dialog', false);
    await page.click('.modal [type=submit]');
    await page.locator('.toast button', { hasText: 'View plan' }).click();
    await page.locator('.plan-day.today .meal', { hasText: 'Banana Bread 2×' }).waitFor();
    await page.click('.plan-day.today [data-add]');
    await page.fill('#plan-q', 'panc');
    await page.locator('.plan-pick[data-recipe]', { hasText: 'Pancakes' }).click();
    await page.locator('.plan-day.today .meal', { hasText: 'Pancakes' }).waitFor();
    await page.locator('.plan-day [data-add]').last().click();
    await page.fill('#plan-q', 'Leftovers');
    await page.locator('[data-words]', { hasText: 'Leftovers' }).click();
    await page.locator('.plan-day:last-of-type .meal, .plan-day .words', { hasText: 'Leftovers' }).first().waitFor();
    await page.getByText('saved on this device only').waitFor();
    await shot(page, '101-plan');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits the phone');
  });
  await step('the plan moves to the account once the table is there', page, async () => {
    await page.unroute('**/rest/v1/meal_plan*');
    for (let i = 0; i < 2; i++) { // moved only once
      await page.reload();
      await page.locator('.meal', { hasText: 'Leftovers' }).waitFor();
      assert.equal(await page.locator('.meal').count(), 3);
      assert.equal(await page.getByText('saved on this device only').count(), 0);
    }
  });
  await step('the plan shows on another device, and nobody else can see or change it', page, async () => {
    const other = await newPage('planner-2');
    await other.goto(BASE + '/#/login');
    await other.fill('#email', email('planner'));
    await other.fill('#password', 'plannerpass1');
    await other.click('button[type=submit]');
    await other.locator('.recipe-card').first().waitFor();
    await other.goto(BASE + '/#/plan');
    await other.waitForFunction(() => document.querySelectorAll('.meal').length === 3);
    const mine = await other.evaluate(async () => { const { sb } = await import('./js/backend.js'); return (await sb.from('meal_plan').select('*')).data; });
    assert.equal(mine.length, 3);
    await other.context().close();
    const nosy = await newPage('nosy');
    await signUp(nosy, 'Nosy', 'nosy', 'nosypass12');
    const got = await nosy.evaluate(async (rows) => {
      const { sb } = await import('./js/backend.js');
      const recipe = rows.find((r) => r.recipe_id);
      const t = () => sb.from('meal_plan');
      return {
        seen: (await t().select('*')).data.length,
        changed: (await t().update({ note: 'x' }).in('id', rows.map((r) => r.id)).select()).data.length,
        removed: (await t().delete().in('id', rows.map((r) => r.id)).select()).data.length,
        asThem: Boolean((await t().insert({ planned_on: '2026-01-01', note: 'x', user_id: recipe.user_id })).error),
        theirRecipe: Boolean((await t().insert({ planned_on: '2026-01-01', recipe_id: recipe.recipe_id })).error),
        own: (await t().insert({ planned_on: '2026-01-01', note: 'mine' })).error,
      };
    }, mine);
    assert.deepEqual(got, { seen: 0, changed: 0, removed: 0, asThem: true, theirRecipe: true, own: null });
    await deleteAccount(nosy, 'nosypass12');
    await nosy.context().close();
  });
  await step('move a meal to next week and remove one', page, async () => {
    await page.click('[aria-label="Change Leftovers"]');
    await page.click('.modal [data-remove]');
    await page.waitForFunction(() => document.querySelectorAll('.meal').length === 2);
    await page.click('[aria-label="Change Pancakes"]');
    const day = await page.inputValue('#meal-day');
    const later = new Date(`${day}T12:00:00Z`);
    later.setUTCDate(later.getUTCDate() + 7);
    await page.fill('#meal-day', later.toISOString().slice(0, 10));
    await page.click('.modal [type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.meal').length === 1);
    await page.click('[aria-label="Week after"]');
    await page.locator('.meal', { hasText: 'Pancakes' }).waitFor();
    await page.click('[aria-label="Change Pancakes"]');
    await page.fill('#meal-day', day);
    await page.click('.modal [type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.meal').length === 0);
    await page.click('.week-nav >> text=This week');
    await page.waitForFunction(() => document.querySelectorAll('.meal').length === 2);
  });
  await step('shop for the week with amounts added up', page, async () => {
    await page.click('#plan-shop');
    const needs = () => page.locator('#plan-needs .t').allInnerTexts();
    await page.locator('#plan-needs [data-need]').first().waitFor();
    assert.deepEqual((await needs()).sort(), ['1 cup milk', '4 eggs', '5 cups flour', '6 bananas']);
    await shot(page, '102-plan-shop', false);
    await page.locator('#plan-needs li', { hasText: 'milk' }).locator('input').uncheck();
    await page.click('.modal [data-save]');
    await page.locator('.toast button', { hasText: 'View list' }).click();
    await page.locator('.shop-list .t', { hasText: '5 cups flour' }).waitFor();
    assert.deepEqual((await page.locator('.shop-list .t').allInnerTexts()).sort(), ['4 eggs', '5 cups flour', '6 bananas']);
    await page.fill('#new', '1 egg');
    await page.click('#add button');
    await page.locator('.shop-list .t', { hasText: '5 eggs' }).waitFor();
    await shot(page, '103-shop-combined');
    await page.locator('.shop-list li', { hasText: '5 eggs' }).locator('label').click();
    await page.locator('.shop-group', { hasText: 'In the cart (1)' }).waitFor();
    await page.waitForTimeout(1200);
    await page.reload();
    await page.locator('.shop-list li.checked', { hasText: '5 eggs' }).waitFor();
    await page.click('[data-how=recipe]');
    await page.locator('.shop-group', { hasText: 'Banana Bread' }).waitFor();
    await page.locator('.shop-group', { hasText: 'In the cart (3)' }).waitFor();
    await page.click('[data-how=combined]');
    await page.click('[aria-label="Remove 5 cups flour"]');
    await page.waitForFunction(() => !document.querySelector('.shop-list').textContent.includes('flour'));
    // Shopping again: recipes already on the list start unticked.
    await page.goto(BASE + '/#/plan');
    await page.click('#plan-shop');
    await page.locator('[data-meal]').first().waitFor();
    assert.equal(await page.locator('[data-meal]:checked').count(), 0);
    await page.click('.modal [data-close]');
  });
  await step('timers run while cooking, and ring', page, async () => {
    await page.click('.meal a:has-text("Banana Bread")');
    await page.locator('.ing-list', { hasText: '3 cups flour' }).waitFor(); // opens at the planned size
    await page.click('text=Start cooking');
    await page.clock.install();
    await page.click('text=Start 50 min timer');
    await page.locator('.timer .time', { hasText: /^(50:00|49:5\d)$/ }).waitFor();
    await page.click('[data-set-timer]');
    await page.fill('#prompt-input', '1:30');
    await page.keyboard.press('ArrowLeft');
    await page.click('.modal [type=submit]');
    await page.waitForFunction(() => document.querySelectorAll('.timer').length === 2);
    await shot(page, '104-timers', false);
    const covers = await page.evaluate(() => { const a = document.querySelector('.timers').getBoundingClientRect(); const b = document.querySelector('.cook-foot').getBoundingClientRect(); return a.bottom > b.top; });
    assert.equal(covers, false, 'timers do not cover the buttons');
    await page.clock.runFor(95000);
    await page.locator('.timer.done', { hasText: 'Time’s up' }).waitFor();
    await shot(page, '105-timer-done', false);
    await page.locator('.timer.done [data-stop]').click();
    await page.locator('.timer [data-pause]').click();
    const held = await page.locator('.timer .time').innerText();
    await page.clock.runFor(5000);
    assert.equal(await page.locator('.timer .time').innerText(), held, 'paused');
    await page.locator('.cook-mode [data-close]').first().click();
    await page.reload();
    await page.locator('.timer .time', { hasText: held }).waitFor(); // still there after a reload
    await shot(page, '106-timer-on-page', false);
    await page.locator('.timer [data-stop]').click();
    await page.waitForFunction(() => !document.querySelector('.timers'));
  });
  await step('clean up the planner account', page, () => deleteAccount(page, 'plannerpass1'));
  await page.context().close();
}

if (want(11)) {
  console.log('\nScenario 11: Sorting many recipes into categories at once');
  const page = await newPage('sorter');
  const names = async () => (await page.locator('.recipe-card h3').allInnerTexts()).sort();
  const shown = (n) => page.waitForFunction((k) => document.querySelectorAll('.recipe-card').length === k, n);
  await step('move several recipes, then undo', page, async () => {
    await signUp(page, 'Sorty', 'sorter', 'sorterpass1');
    for (const t of ['Alpha', 'Beta', 'Gamma']) await typeIn(page, { title: t, ingredients: '1 egg' });
    await page.goto(BASE + '/#/');
    await shown(3);
    await page.click('#select');
    await page.click('.recipe-card:has-text("Alpha")');
    await page.click('.recipe-card:has-text("Beta")');
    assert.match(page.url(), /#\/$/, 'tapping selects instead of opening');
    await page.locator('.select-bar', { hasText: '2 selected' }).waitFor();
    await shot(page, '110-select');
    await page.click('[data-change]');
    await page.click('#bulk-cats .chip:has-text("Desserts")');
    await page.fill('#bulk-new', 'Party food');
    await shot(page, '111-bulk-category', false);
    await page.click('.modal [type=submit]');
    await toast(page, 'Changed 2 recipes');
    await page.click('#chips .chip:has-text("Party food")');
    await shown(2);
    assert.deepEqual(await names(), ['Alpha', 'Beta']);
    await page.click('#chips .chip:has-text("Desserts")');
    await page.locator('.toast button', { hasText: 'Undo' }).click();
    await toast(page, 'Put back');
    await page.click('#chips .chip:has-text("All")');
    await shown(3);
    await page.click('#chips .chip:has-text("All")');
    assert.equal(await page.locator('#chips .chip:has-text("Desserts")').count(), 0);
  });
  await step('select all, add, take out, and only what is shown', page, async () => {
    const change = async (mode, cat) => {
      await page.click('[data-change]');
      await page.selectOption('#bulk-mode', mode);
      await page.click(`#bulk-cats .chip:has-text("${cat}")`);
      await page.click('.modal [type=submit]');
      await page.waitForFunction(() => !document.querySelector('.modal') && document.querySelector('.select-bar').hidden);
    };
    await page.click('#select');
    await page.click('[data-all]');
    await change('add', 'Sides');
    await page.locator('#chips .chip:has-text("Sides")', { hasText: '3' }).waitFor();
    await page.click('#select');
    await page.click('.recipe-card:has-text("Gamma")');
    await change('add', 'Salads');
    await page.click('#chips .chip:has-text("Sides")');
    await shown(3);
    await page.click('#select');
    await page.click('[data-all]');
    await page.fill('#q', 'Gamma');
    await shown(1);
    await page.locator('.select-bar', { hasText: '1 selected' }).waitFor();
    await change('remove', 'Sides');
    await page.fill('#q', '');
    await shown(2);
    assert.deepEqual(await names(), ['Alpha', 'Beta']);
    await page.click('#chips .chip:has-text("Salads")');
    await shown(1);
    assert.deepEqual(await names(), ['Gamma']);
  });
  await step('works in the list view with the keyboard', page, async () => {
    await page.click('#chips .chip:has-text("All")');
    await page.click('[data-view=text]');
    await page.click('#select');
    await page.locator('.recipe-line').first().focus();
    await page.keyboard.press(' ');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.locator('.select-bar', { hasText: '2 selected' }).waitFor();
    await shot(page, '112-select-list');
    await page.click('#select');
    await page.locator('.recipe-line').first().click();
    await page.locator('.recipe-info h1').waitFor();
  });
  await step('clean up the sorter account', page, () => deleteAccount(page, 'sorterpass1'));
  await page.context().close();
}

await browser.close();

// Safety net: delete any test account a failed step left behind.
const SUPA = 'https://nlaqojnjghyorpvebndb.supabase.co';
const PUB = 'sb_publishable_YZeko-X8eAsIEa8NVifgFQ_ggt9rAbr';
const TEST_ACCOUNTS = [['dad', 'smokehouse1'], ['dad', 'grillmaster'], ['bob', 'bobspassword'], ['tab', 'tabletpass'],
  ['grandpa', 'sharepass1'], ['kid', 'kidpass123'], ['famdad', 'famdadpass1'], ['famme', 'fammepass1'], ['famstranger', 'strangerpass1'], ['importer', 'importpass1'],
  ['grandma', 'cardspass1'], ['tweaker', 'tweakpass1'], ['online', 'onlinepass1'], ['planner', 'plannerpass1'], ['nosy', 'nosypass12'], ['sorter', 'sorterpass1']];
let leftovers = 0;
for (const [who, password] of TEST_ACCOUNTS) {
  const signIn = () => fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: PUB, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email(who), password }),
  });
  let res = await signIn();
  // Too many sign-ins at once: wait, so no test account is left behind.
  for (let i = 0; res.status === 429 && i < 6; i++) { await new Promise((r) => { setTimeout(r, 10000); }); res = await signIn(); }
  if (!res.ok) continue;
  const { access_token } = await res.json();
  const del = await fetch(`${SUPA}/functions/v1/delete-account`, { method: 'POST', headers: { apikey: PUB, Authorization: `Bearer ${access_token}` } });
  leftovers++;
  if (!del.ok) problems.push(`cleanup: could not delete ${email(who)}`);
}
if (leftovers) console.log(`(cleaned up ${leftovers} leftover test account${leftovers > 1 ? 's' : ''})`);
site.close();
fixtures.close();
fs.rmSync(dataDir, { recursive: true, force: true });

console.log(`\n${passed} steps passed, ${problems.length} problem(s)`);
for (const p of problems) console.log('  - ' + p);
console.log(`Screenshots: ${SHOTS}`);
process.exit(problems.length ? 1 : 0);
