import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutText, tidy } from '../public/js/lib/ocr-layout.js';
import { findSlope } from '../public/js/lib/straighten.js';
import { recipesFromPhotos, sectionFromPhotos } from '../public/js/lib/photo-recipe.js';
import { fractionToCheck, decideFraction } from '../public/js/lib/fractions.js';
import { parseRecipeText, parseSection } from '../public/js/lib/text-parse.js';

const at = (x, y, text, w = text.length * 10) => ({ text, box: { x, y, width: w, height: 24 } });
const ING = ['1 cup butter, softened', '2 eggs, beaten', '1 1/2 cups flour', '1 tsp. salt'];
const STEPS = ['1. Cream the butter until it is light', 'and fluffy.', '2. Beat in the eggs.', '3. Bake for 10 minutes.'];

test('ingredients beside directions are read one column at a time', () => {
  const d = parseRecipeText(layoutText([
    at(100, 0, 'Oatmeal Cookies', 600), at(0, 60, 'INGREDIENTS'), at(400, 62, 'DIRECTIONS'),
    ...ING.map((t, i) => at(0, 100 + i * 40, t)), ...STEPS.map((t, i) => at(400, 102 + i * 32, t)),
  ]), { ocr: true });
  assert.equal(d.title, 'Oatmeal Cookies');
  assert.deepEqual(d.ingredients, ING);
  assert.deepEqual(d.instructions, ['Cream the butter until it is light and fluffy.', 'Beat in the eggs.', 'Bake for 10 minutes.']);
});

test('directions on the left, ingredients on the right', () => {
  const d = parseRecipeText(layoutText([
    at(100, 0, 'Oatmeal Cookies', 600), at(0, 60, 'Directions'), at(500, 62, 'Ingredients'),
    ...STEPS.map((t, i) => at(0, 100 + i * 32, t)), ...ING.map((t, i) => at(500, 102 + i * 40, t)),
  ]), { ocr: true });
  assert.deepEqual(d.ingredients, ING);
  assert.equal(d.instructions.length, 3);
});

test('two columns of ingredients above the method', () => {
  const d = parseRecipeText(layoutText([
    at(0, 0, 'Ingredients'), ...ING.map((t, i) => at(0, 40 + i * 30, t)), ...['1 cup sugar', '1 cup oats', '2 tbsp. milk'].map((t, i) => at(400, 41 + i * 30, t)),
    at(0, 200, 'Method'), at(0, 240, 'Mix everything together in a large bowl and bake until golden.', 640),
  ]), { ocr: true });
  assert.deepEqual(d.ingredients, [...ING, '1 cup sugar', '1 cup oats', '2 tbsp. milk']);
  assert.deepEqual(d.instructions, ['Mix everything together in a large bowl and bake until golden.']);
});

test('amounts printed apart from their ingredients stay on the same line', () => {
  const rows = [['1 cup', 'butter'], ['2', 'eggs'], ['3 cups', 'flour'], ['1 tsp', 'salt']];
  assert.deepEqual(layoutText(rows.flatMap(([a, b], i) => [at(0, i * 40, a), at(200, i * 40 + 2, b)])).split('\n'), rows.map((r) => r.join(' ')));
});

test('small reading mistakes are fixed', () => {
  assert.equal(tidy('Preheat to 35o degrees F.Grease'), 'Preheat to 350 degrees F. Grease');
  assert.equal(tidy('11/2cups butter,softened'), '1 1/2 cups butter, softened');
  assert.equal(tidy('baking sheetsandbake'), 'baking sheets and bake');
  for (const ok of ['1 cup buttermilk', '2 tbsp cornstarch', 'overnight', 'into the cooler', 'mixing bowl', 'McDonald sauce', 'creamer', 'panko', 'topping']) assert.equal(tidy(ok), ok);
});

test('unlabelled ingredients above labelled directions are kept', () => {
  const d = parseRecipeText('Pancakes\n1 cup flour\n1 egg\nDirections\nMix and fry.');
  assert.equal(d.title, 'Pancakes');
  assert.deepEqual(d.ingredients, ['1 cup flour', '1 egg']);
});

test('a photo of one part of a recipe', () => {
  assert.deepEqual(parseSection(ING.join('\n'), 'ingredients'), ING);
  assert.deepEqual(parseSection(`Ingredients\n${ING.join('\n')}`, 'ingredients'), ING);
  assert.deepEqual(parseSection(`Cookies\nIngredients\n${ING.join('\n')}\nDirections\n1. Bake it.`, 'ingredients'), ING);
  assert.deepEqual(parseSection('1. Mix the flour\nand eggs.\n2. Bake.', 'instructions'), ['Mix the flour and eggs.', 'Bake.']);
  assert.deepEqual(parseSection('', 'ingredients'), []);
});

test('finds how far a page is tilted', () => {
  const w = 600; const h = 600;
  const page = (slope) => {
    const g = new Uint8Array(w * h).fill(240);
    for (let line = 60; line < 540; line += 24) {
      for (let x = 60; x < 540; x++) if (x % 9 < 3) for (let t = 0; t < 9; t++) g[(Math.round(line + (x - w / 2) * slope) + t) * w + x] = 30;
    }
    return g;
  };
  assert.deepEqual(findSlope(page(0), w, h), { a: 0, b: 0 });
  for (const s of [-0.1, 0.06]) assert.ok(Math.abs(findSlope(page(s), w, h).a - s) < 0.006);
  assert.deepEqual(findSlope(new Uint8Array(w * h).fill(200), w, h), { a: 0, b: 0 });
});

const COOK = ['Heat the oil in a large pot. Add the', 'onions and cook until soft.', 'Pour in the wine and simmer.', 'Return the chicken to the pot and', 'cook until tender.'];
const gapped = (lines, x, y, breaks) => { let at_ = y; return lines.map((t, i) => { if (i) at_ += breaks.includes(i) ? 48 : 28; return at(x, at_, t); }); };

test('cookbook page without headings: story, sidebar ingredients, page number', () => {
  const [d, ...more] = recipesFromPhotos([[
    { text: 'Braised Chicken', box: { x: 0, y: 0, width: 500, height: 50 } },
    at(0, 80, 'This is the dish my grandmother made every Sunday when the family came over.'),
    at(0, 140, 'SERVES 4 TO 6'),
    ...gapped(['2 tablespoons olive oil', '8 chicken thighs', '1 (28-ounce) can whole', 'peeled tomatoes', 'Kosher salt'], 0, 180, [1, 2, 4]),
    ...gapped(COOK, 330, 142, [2, 3]),
    at(0, 700, '128'), at(500, 700, 'WEEKNIGHT DINNERS'),
  ]]);
  assert.equal(more.length, 0);
  assert.equal(d.title, 'Braised Chicken');
  assert.equal(d.servings, '4 TO 6');
  assert.match(d.description, /^This is the dish/);
  assert.deepEqual(d.ingredients, ['2 tablespoons olive oil', '8 chicken thighs', '1 (28-ounce) can whole peeled tomatoes', 'Kosher salt']);
  assert.deepEqual(d.instructions, ['Heat the oil in a large pot. Add the onions and cook until soft.', 'Pour in the wine and simmer.', 'Return the chicken to the pot and cook until tender.']);
});

const twoRecipes = [
  at(200, 0, 'BUTTERMILK CAKE'), at(0, 40, '2 c. sugar'), at(0, 70, '2 eggs'), at(0, 110, 'Mix all together and bake at 350 for 30 minutes.'), at(300, 140, 'Mrs. Harold Jensen'),
  at(200, 200, 'CHICKEN BAKE'), at(0, 240, '1 can soup'), at(0, 270, '2 c. rice'), at(0, 310, 'Put in a dish and bake until hot.'),
];
test('two recipes on one page are kept apart', () => {
  const r = recipesFromPhotos([twoRecipes]);
  assert.deepEqual(r.map((d) => d.title), ['BUTTERMILK CAKE', 'CHICKEN BAKE']);
  assert.deepEqual(r.map((d) => d.ingredients), [['2 c. sugar', '2 eggs'], ['1 can soup', '2 c. rice']]);
  assert.deepEqual(r.map((d) => d.instructions.length), [1, 1]);
  assert.match(r[0].notes, /Jensen/);
});

test('large step numbers and sub-lists', () => {
  const [d] = recipesFromPhotos([[
    at(0, 0, '1 pound spaghetti'), at(0, 30, '3 tablespoons butter'), at(0, 70, 'FOR THE SAUCE'), at(0, 100, '1 cup cream'),
    { text: '1', box: { x: 0, y: 160, width: 24, height: 50 } }, at(50, 165, 'Boil the spaghetti in a large pot'), at(50, 193, 'until just tender.'),
    { text: '2 W', box: { x: 0, y: 240, width: 40, height: 50 } }, at(50, 245, 'Whisk the cream and butter well.'),
  ]]);
  assert.deepEqual(d.ingredients, ['1 pound spaghetti', '3 tablespoons butter', 'For the sauce:', '1 cup cream']);
  assert.deepEqual(d.instructions, ['Boil the spaghetti in a large pot until just tender.', 'Whisk the cream and butter well.']);
});

test('one section from a photo', () => {
  assert.deepEqual(sectionFromPhotos([gapped(COOK, 0, 0, [2, 3])], 'instructions').length, 3);
  assert.deepEqual(sectionFromPhotos([[at(0, 0, '1 cup rice'), at(0, 40, 'Salt')]], 'ingredients'), ['1 cup rice', 'Salt']);
});

test('small fractions are worked out from several readings', () => {
  const read = (text, confidence = 1) => ({ text, confidence });
  const no = read('I', 0.3);
  assert.equal(decideFraction({ reads: ['½', '½', '½'], bottom: read('3'), top: read('1'), one: true, wide: false }), '1/3');
  assert.equal(decideFraction({ reads: ['½', '2½'], bottom: read('3'), top: read('2'), one: true, wide: false }), '2/3');
  assert.equal(decideFraction({ reads: ['1½', '1½'], bottom: read('3'), top: read('1'), one: false, wide: true }), '1 1/3');
  assert.equal(decideFraction({ reads: ['214', '2½4', '21/4'], bottom: no, top: no, one: false, wide: true }), '2 1/4');
  assert.equal(decideFraction({ reads: ['1½', '1½'], bottom: read('2'), top: read('1'), one: false, wide: true }), '1 1/2');
  // Ordinary amounts are left alone.
  assert.equal(decideFraction({ reads: ['1', '1'], bottom: read('1'), top: read('1'), one: true, wide: false }), null);
  assert.equal(decideFraction({ reads: ['12', '12'], bottom: read('2'), top: read('1'), one: false, wide: true }), null);
  for (const t of ['1 1/2 cups flour', '1/3 cup honey', '2 eggs', '350 degrees', 'Stir well.', '12 large eggs']) assert.equal(fractionToCheck(t), null, t);
  assert.equal(tidy('14 cup sugar'), '1/4 cup sugar');
  for (const ok of ['12 cups water', '1 14-ounce can', '12 large eggs', '12 lb. turkey', '13-inch pan']) assert.equal(tidy(ok), ok);
});
