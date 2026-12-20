import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractRecipeFromHtml, findRecipeNodes, cleanText } from '../supabase/functions/_shared/html.js';
import { parseRecipeText } from '../public/js/lib/text-parse.js';
import { isPrivateAddress } from '../supabase/functions/_shared/fetch.js';

const page = (head, body = '') => `<!doctype html><html><head><title>Page Title | Site</title>${head}</head><body>${body}</body></html>`;
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;

test('JSON-LD: plain Recipe object', () => {
  const html = page(ld({
    '@context': 'https://schema.org', '@type': 'Recipe', name: 'Best Chili',
    image: ['https://x.com/a.jpg', 'https://x.com/b.jpg'],
    recipeYield: ['6', '6 servings'], prepTime: 'PT15M', cookTime: 'PT1H', totalTime: 'PT1H15M',
    recipeIngredient: ['2 lb ground beef', '1 &amp; ½ cups beans', '<b>1</b> onion'],
    recipeInstructions: [{ '@type': 'HowToStep', text: 'Brown the beef.' }, { '@type': 'HowToStep', text: 'Add everything &amp; simmer.' }],
    recipeCategory: 'Main Dish', keywords: 'chili, beef',
  }));
  const d = extractRecipeFromHtml(html, 'https://www.example.com/chili');
  assert.equal(d.found, true);
  assert.equal(d.title, 'Best Chili');
  assert.equal(d.image, 'https://x.com/a.jpg');
  assert.equal(d.servings, '6 servings');
  assert.equal(d.prep_minutes, 15);
  assert.equal(d.cook_minutes, 60);
  assert.equal(d.total_minutes, 75);
  assert.deepEqual(d.ingredients, ['2 lb ground beef', '1 & 1/2 cups beans', '1 onion']);
  assert.deepEqual(d.instructions, ['Brown the beef.', 'Add everything & simmer.']);
  assert.ok(d.suggested_categories.includes('Main Dish'));
  assert.equal(d.source_name, 'example.com');
});

test('JSON-LD: @graph, array @type, HowToSection, ImageObject', () => {
  const html = page(ld({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'x' },
      {
        '@type': ['Recipe', 'NewsArticle'], name: 'Layer Cake',
        image: { '@type': 'ImageObject', url: '/img/cake.jpg' },
        recipeIngredient: ['2 cups flour'],
        recipeInstructions: [
          { '@type': 'HowToSection', name: 'Cake', itemListElement: [{ '@type': 'HowToStep', text: 'Bake.' }] },
          { '@type': 'HowToSection', name: 'Frosting', itemListElement: [{ '@type': 'HowToStep', text: 'Whip.' }] },
        ],
      },
    ],
  }));
  const d = extractRecipeFromHtml(html, 'https://bake.example/cake');
  assert.equal(d.title, 'Layer Cake');
  assert.equal(d.image, 'https://bake.example/img/cake.jpg');
  assert.deepEqual(d.instructions, ['Cake:', 'Bake.', 'Frosting:', 'Whip.']);
});

test('JSON-LD: instructions as a single string with numbers', () => {
  const html = page(ld({ '@type': 'Recipe', name: 'Toast', recipeIngredient: ['1 slice bread'], recipeInstructions: '1. Toast the bread. 2. Butter it. 3. Eat.' }));
  const d = extractRecipeFromHtml(html, 'https://t.example/');
  assert.deepEqual(d.instructions, ['Toast the bread.', 'Butter it.', 'Eat.']);
});

test('JSON-LD: broken JSON with raw newlines still parses', () => {
  const html = page(`<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["1 cup water",],"recipeInstructions":"Heat
  it up."}</script>`);
  const d = extractRecipeFromHtml(html, 'https://s.example/');
  assert.equal(d.title, 'Soup');
  assert.equal(d.found, true);
});

test('JSON-LD: picks the most complete recipe when several exist', () => {
  const html = page(ld([
    { '@type': 'Recipe', name: 'Teaser', recipeIngredient: ['1 egg'] },
    { '@type': 'Recipe', name: 'Real One', recipeIngredient: ['1 egg', '2 cups milk', '1 cup flour'], recipeInstructions: ['Mix.', 'Cook.'] },
  ]));
  assert.equal(extractRecipeFromHtml(html, 'https://m.example/').title, 'Real One');
});

test('microdata fallback', () => {
  const html = page('', `<div itemscope itemtype="http://schema.org/Recipe">
    <h1 itemprop="name">Pancakes</h1>
    <span itemprop="recipeYield">4</span>
    <meta itemprop="prepTime" content="PT10M">
    <li itemprop="recipeIngredient">1 cup flour</li><li itemprop="recipeIngredient">1 egg</li>
    <div itemprop="recipeInstructions"><ol><li>Mix.</li><li>Fry.</li></ol></div>
  </div>`);
  const d = extractRecipeFromHtml(html, 'https://p.example/');
  assert.equal(d.title, 'Pancakes');
  assert.equal(d.servings, '4');
  assert.equal(d.prep_minutes, 10);
  assert.deepEqual(d.ingredients, ['1 cup flour', '1 egg']);
  assert.deepEqual(d.instructions, ['Mix.', 'Fry.']);
});

test('WP Recipe Maker plugin fallback', () => {
  const html = page('<meta property="og:image" content="https://w.example/pic.jpg">', `
    <h2 class="wprm-recipe-name">Grandma's Cookies</h2>
    <div class="wprm-recipe-ingredients-container"><ul><li>1 cup sugar</li><li>2 eggs</li></ul></div>
    <div class="wprm-recipe-instructions-container"><ul><li>Cream.</li><li>Bake.</li></ul></div>`);
  const d = extractRecipeFromHtml(html, 'https://w.example/cookies');
  assert.equal(d.title, "Grandma's Cookies");
  assert.equal(d.image, 'https://w.example/pic.jpg');
  assert.equal(d.found, true);
  assert.equal(d.method, 'page');
});

test('generic headings fallback', () => {
  const html = page('', `<article><h1>Lemonade</h1><p>Long story about summer...</p>
    <h2>Ingredients</h2><ul><li>4 lemons</li><li>1 cup sugar</li></ul>
    <h2>Directions</h2><ol><li>Squeeze lemons.</li><li>Stir in sugar.</li></ol></article>`);
  const d = extractRecipeFromHtml(html, 'https://l.example/');
  assert.equal(d.found, true);
  assert.deepEqual(d.ingredients, ['4 lemons', '1 cup sugar']);
  assert.equal(d.title, 'Page Title');
});

test('page with no recipe reports found=false', () => {
  const d = extractRecipeFromHtml(page('', '<p>Hello world</p>'), 'https://n.example/');
  assert.equal(d.found, false);
});

test('findRecipeNodes walks nested structures', () => {
  const nodes = findRecipeNodes({ mainEntity: { itemListElement: [{ item: { '@type': 'Recipe', name: 'A' } }] } });
  assert.equal(nodes.length, 1);
});

test('cleanText strips tags and entities', () => {
  assert.equal(cleanText('Mix &amp; <em>stir</em>&nbsp;well'), 'Mix & stir well');
});

// ---------------- text parser ----------------

test('text: neat recipe with headings', () => {
  const d = parseRecipeText(`Grandma's Banana Bread
A moist, easy loaf.
Serves 8
Prep time: 15 minutes
Bake time: 1 hour

Ingredients
3 ripe bananas
1/3 cup melted butter
• 1 tsp baking soda
- Pinch of salt

Instructions
1. Preheat oven to 350°F.
2. Mash the bananas
with a fork in a bowl.
3. Mix in everything else and bake.

Notes
Freezes well.`);
  assert.equal(d.title, "Grandma's Banana Bread");
  assert.equal(d.description, 'A moist, easy loaf.');
  assert.equal(d.servings, '8');
  assert.equal(d.prep_minutes, 15);
  assert.equal(d.cook_minutes, 60);
  assert.deepEqual(d.ingredients, ['3 ripe bananas', '1/3 cup melted butter', '1 tsp baking soda', 'Pinch of salt']);
  assert.deepEqual(d.instructions, ['Preheat oven to 350°F.', 'Mash the bananas with a fork in a bowl.', 'Mix in everything else and bake.']);
  assert.equal(d.notes, 'Freezes well.');
});

test('text: no headings, classified by shape', () => {
  const d = parseRecipeText(`Easy Guacamole
2 avocados
1/2 lime, juiced
1/4 tsp salt
Mash the avocados in a bowl with a fork until mostly smooth.
Stir in the lime juice and salt, then taste and adjust.`);
  assert.equal(d.title, 'Easy Guacamole');
  assert.equal(d.ingredients.length, 3);
  assert.equal(d.instructions.length, 2);
});

test('text: whole web page copy skips the story, comments and nutrition', () => {
  const d = parseRecipeText(`Jump to Recipe
The Best Chocolate Chip Cookies
Posted by Jane on June 3
I remember the summer of 1998 when my grandmother first baked these cookies in her tiny kitchen. The smell filled the whole house and we could not wait for them to cool. Over the years I tweaked the recipe many times and here is what I learned about butter temperature and resting the dough.
Why you'll love this recipe
It's easy. It's chewy. It's the best.
Ingredients
You only need a few pantry staples like flour, sugar and butter.
Instructions
First you cream the butter, then add the rest.
The Best Chocolate Chip Cookies
Prep Time: 15 mins
Cook Time: 10 mins
Servings: 24 cookies
Ingredients
1 cup butter, softened
1 cup white sugar
2 eggs
3 cups all-purpose flour
2 cups chocolate chips
Instructions
Preheat oven to 350 degrees F.
Cream together the butter and sugar until smooth.
Beat in the eggs one at a time, then stir in the flour and chips.
Bake for 10 minutes in the preheated oven.
Notes
Chill the dough for thicker cookies.
Nutrition
Calories: 200kcal
Did you make this recipe?
Comments
Bob says: These were great!`);
  assert.equal(d.title, 'The Best Chocolate Chip Cookies');
  assert.equal(d.description, '', 'life story should not become the description');
  assert.equal(d.servings, '24 cookies');
  assert.equal(d.prep_minutes, 15);
  assert.equal(d.cook_minutes, 10);
  assert.deepEqual(d.ingredients, ['1 cup butter, softened', '1 cup white sugar', '2 eggs', '3 cups all-purpose flour', '2 cups chocolate chips']);
  assert.equal(d.instructions.length, 4);
  assert.equal(d.instructions[0], 'Preheat oven to 350 degrees F.');
  assert.equal(d.notes, 'Chill the dough for thicker cookies.');
  assert.ok(!JSON.stringify(d).includes('Bob says'));
  assert.ok(!JSON.stringify(d).includes('Calories'));
});

test('text: "Step 1" lines and section headings', () => {
  const d = parseRecipeText(`Pie
Ingredients
For the crust:
2 cups flour
For the filling:
4 apples
Method
Step 1
Make the crust.
Step 2
Fill and bake.`);
  assert.deepEqual(d.ingredients, ['For the crust:', '2 cups flour', 'For the filling:', '4 apples']);
  assert.deepEqual(d.instructions, ['Make the crust.', 'Fill and bake.']);
});

test('text: empty input', () => {
  const d = parseRecipeText('');
  assert.equal(d.title, '');
  assert.deepEqual(d.ingredients, []);
});

// ---------------- network safety ----------------

test('private addresses are blocked', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.5', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '100.64.0.1']) {
    assert.ok(isPrivateAddress(ip), ip);
  }
  for (const ip of ['8.8.8.8', '151.101.1.1', '2606:4700::1111']) assert.ok(!isPrivateAddress(ip), ip);
});

test('OCR cleanup fixes common scanning mistakes', () => {
  const raw = `Chewy Oatmeal Cookies
Makes 24 cookies - Prep time: 15 minutes - Bake time: 12 minutes
Ingredients
¢ 1 cup butter, softened
« 1/2 cup white sugar o 2eggs
e 11/2 cups all-purpose flour
Directions
1. Preheat the oven to 350 degrees F.
o. Cream the butter and sugar until fluffy. Beat in the eggs and
vanilla.
3. Bake.`;
  const d = parseRecipeText(raw, { ocr: true });
  assert.equal(d.servings, '24 cookies');
  assert.equal(d.prep_minutes, 15);
  assert.equal(d.cook_minutes, 12);
  assert.deepEqual(d.ingredients, ['1 cup butter, softened', '1/2 cup white sugar', '2 eggs', '1 1/2 cups all-purpose flour']);
  assert.deepEqual(d.instructions, ['Preheat the oven to 350 degrees F.', 'Cream the butter and sugar until fluffy. Beat in the eggs and vanilla.', 'Bake.']);
});

test('servings ranges with dashes are kept together', () => {
  assert.equal(parseRecipeText('Chili\nServes 4 - 6\nIngredients\n1 lb beef').servings, '4 - 6');
});

test('cloud function copy of recipe helpers is up to date', async () => {
  const fs = await import('node:fs');
  const original = fs.readFileSync('public/js/lib/recipe-utils.js', 'utf8');
  const copy = fs.readFileSync('supabase/functions/_shared/recipe-utils.js', 'utf8');
  assert.ok(copy.endsWith(original), 'run: node scripts/sync-shared.js');
});
