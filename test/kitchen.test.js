// Combined shopping list and cooking timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { combineItems } from '../public/js/lib/combine-shopping.js';
import { stepTimes, clockTime, spokenTime } from '../public/js/lib/step-times.js';

const combine = (...lines) => combineItems(lines.map((text, id) => ({ id, text }))).map((g) => g.text);

test('adds up the same ingredient', () => {
  assert.deepEqual(combine('2 cups flour', '1 cup flour, sifted'), ['3 cups flour']);
  assert.deepEqual(combine('1 large onion, diced', '2 onions'), ['3 onions']);
  assert.deepEqual(combine('1 onion', '1 small onion, chopped'), ['2 onions']);
  assert.deepEqual(combine('3 cloves garlic, minced', '2 garlic cloves', '1 clove garlic'), ['6 cloves garlic']);
  assert.deepEqual(combine('2 eggs', '1 egg', '3 large eggs, beaten'), ['6 eggs']);
  assert.deepEqual(combine('1 tomato', '2 ripe tomatoes', '1 tomato, diced'), ['2 tomatoes', '2 ripe tomatoes']);
  assert.deepEqual(combine('½ cup sugar', '1/4 cup sugar'), ['3/4 cup sugar']);
});

test('changes between measurements', () => {
  assert.deepEqual(combine('2 tablespoons butter', '1/2 cup butter, softened'), ['10 tbsp butter']);
  assert.deepEqual(combine('1 tsp salt', '1/2 tsp salt'), ['1 1/2 tsp salt']);
  assert.deepEqual(combine('4 tbsp olive oil', '4 tbsp olive oil'), ['1/2 cup olive oil']);
  assert.deepEqual(combine('1 cup sugar', '5 tsp sugar'), ['1 1/8 cups sugar']);
  assert.deepEqual(combine('1/3 cup oil', '1/3 cup oil'), ['2/3 cup oil']);
  assert.deepEqual(combine('1/8 tsp nutmeg', '1/8 tsp nutmeg'), ['1/4 tsp nutmeg']);
  assert.deepEqual(combine('1 lb ground beef', '8 oz ground beef'), ['1 1/2 lb ground beef']);
  assert.deepEqual(combine('800 g chicken', '400g chicken'), ['1.2 kg chicken']);
  assert.deepEqual(combine('1 cup milk', '250 ml milk'), ['1 cup + 250 ml milk']);
  assert.deepEqual(combine('2–3 carrots', '1 carrot'), ['3–4 carrots']);
});

test('salt without an amount, and things typed twice', () => {
  assert.deepEqual(combine('1 tsp salt', 'salt to taste'), ['1 tsp salt, plus some extra']);
  assert.deepEqual(combine('milk', 'Milk'), ['milk']);
});

test('keeps different things apart', () => {
  for (const pair of [['1 cup sugar', '1 cup brown sugar'], ['1 can diced tomatoes', '2 tomatoes'], ['1 (14 oz) can tomatoes', '1 (28 oz) can tomatoes'],
    ['1 can crushed tomatoes', '1 can diced tomatoes'], ['1 cup butter or margarine', '1 cup butter'], ['1 cup plus 2 tbsp flour', '1 cup flour'], ['fresh basil', 'dried basil'],
    ['1 cup baking soda', '1 cup baking powder'], ['1 red onion', '1 onion'], ['1 cup chicken broth', '1 lb chicken']]) assert.deepEqual(combine(...pair), pair);
  assert.deepEqual(combine('1 (14 oz) can black beans', '2 (14 oz) cans black beans, drained'), ['3 (14 oz) cans black beans']);
  assert.deepEqual(combine('2 cups molasses', '1 cup asparagus'), ['2 cups molasses', '1 cup asparagus']);
});

test('every line stays in exactly one group', () => {
  const lines = ['2 cups flour', 'salt', '1 cup flour', '', '???', '1/0 cup x', 'eggs', '2 eggs'].map((text, id) => ({ id, text }));
  assert.deepEqual(combineItems(lines).flatMap((g) => g.items.map((i) => i.id)).sort(), lines.map((l) => l.id));
});

test('finds times in steps', () => {
  const times = (t) => stepTimes(t).map((x) => [x.seconds, x.label]);
  assert.deepEqual(times('Bake at 350 degrees for 25 to 30 minutes.'), [[1500, '25–30 min']]);
  assert.deepEqual(times('Simmer 1 hour 30 minutes, then rest 10 mins.'), [[5400, '1 hr 30 min'], [600, '10 min']]);
  assert.deepEqual(times('Simmer for 1½ hours'), [[5400, '1 hr 30 min']]);
  assert.deepEqual(times('Let rise for an hour and a half.'), [[5400, '1 hr 30 min']]);
  assert.deepEqual(times('Chill half an hour'), [[1800, '30 min']]);
  assert.deepEqual(times('Fry two to three minutes per side, about 5-minute total'), [[120, '2–3 min'], [300, '5 min']]);
  assert.deepEqual(times('Microwave 45 seconds'), [[45, '45 sec']]);
  assert.deepEqual(times('Roast 1 to 2 hours'), [[3600, '1 hr – 2 hr']]);
  assert.deepEqual(times('Add 2 cups milk and 3 eggs. Heat to 350. Cut in 1/2 inch slices.'), []);
  assert.deepEqual(times('Wait a minute'), [[60, '1 min']]);
});

test('shows time left', () => {
  assert.equal(clockTime(65), '1:05');
  assert.equal(clockTime(3700), '1:01:40');
  assert.equal(clockTime(-3), '0:00');
  assert.equal(spokenTime(90), '1 min 30 sec');
});

// ---------- PDFs ----------
const { piecesToBoxes, splitSpread, dropRepeats, recipesFromPages } = await import('../public/js/lib/pdf-pages.js');
const piece = (text, x, y, h = 11) => ({ text, x, y, w: text.length * h * 0.5, h });
const recipe = (title, x = 40) => [piece(title, x, 80, 24), piece('Ingredients', x, 120), piece('2 cups flour', x, 140), piece('1 egg', x, 156), piece('3 tbsp sugar', x, 172),
  piece('Directions', x, 210), piece('Mix everything together well.', x, 230), piece('Bake until golden.', x, 262)];

test('PDF: joins pieces of a line, keeps columns and step numbers apart, drops what the browser printed', () => {
  const texts = (p) => piecesToBoxes(p, 800).map((b) => b.text);
  assert.deepEqual(texts([piece('1', 40, 100), piece('1', 47, 97, 6), piece('⁄', 50, 100), piece('2', 54, 102, 6), piece('cups', 62, 100), piece('Heat the oven.', 300, 100)]), ['1 1/2 cups', 'Heat the oven.'].map((t) => t.replace('1 1/2', '11/2')));
  assert.deepEqual(texts([piece('1', 40, 104, 20), piece('Combine the flour', 54, 100)]), ['1', 'Combine the flour']);
  assert.deepEqual(texts([piece('12/28/26, 3:14 PM', 40, 20), piece('Soup', 40, 100, 20), piece('https://x.com/soup 1/2', 40, 780)]), ['Soup']);
  assert.deepEqual(texts([piece('B E A N  D I P', 40, 100, 20)]), ['BEAN DIP']);
});

test('PDF: a cookbook becomes separate recipes, also two to a sheet', () => {
  const pages = ['Pancakes', 'Sugar Cookies', 'Corn Muffins', 'Quick Waffles'].map((t, i) => piecesToBoxes([...recipe(t), piece('ALWAYS WASH YOUR HANDS', 40, 40, 26), piece(String(i + 3), 300, 770)], 800));
  assert.deepEqual(recipesFromPages(pages).map((r) => [r.draft.title, r.draft.ingredients.length, r.draft.instructions.length, r.from]), [['Pancakes', 3, 2, 1], ['Sugar Cookies', 3, 2, 2], ['Corn Muffins', 3, 2, 3], ['Quick Waffles', 3, 2, 4]]);
  const sheet = piecesToBoxes([...recipe('Pancakes'), ...recipe('Sugar Cookies', 440)], 600);
  assert.equal(splitSpread(sheet, 800, 600).length, 2);
  assert.equal(splitSpread(piecesToBoxes(recipe('Pancakes'), 600), 800, 600).length, 1);
  assert.equal(dropRepeats(pages)[0].some((b) => b.text === 'Ingredients'), true);
});

test('PDF: a recipe that runs onto the next page stays whole', () => {
  const [a, b] = [recipe('Pancakes'), [piece('Serve warm with syrup and butter.', 40, 80), piece('Keep leftovers in the fridge.', 40, 112)]].map((p) => piecesToBoxes(p, 800));
  const found = recipesFromPages([a, b]);
  assert.equal(found.length, 1);
  assert.match(found[0].draft.instructions.join(' '), /golden\. Serve warm.*fridge\.$/);
});
