// Things found by using the app as different kinds of cooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleIngredient, scaleServings } from '../public/js/lib/recipe-utils.js';
import { parseRecipeText } from '../public/js/lib/text-parse.js';
import { guessCategories } from '../public/js/lib/categorize.js';
import { diffLines } from '../public/js/lib/line-diff.js';
import { tidyDraft } from '../public/js/lib/tidy-draft.js';

test('scaling: thousands, conversions, package sizes and lead-in words', () => {
  for (const [line, f, want] of [
    ['1,000 g flour', 2, '2000 g flour'],
    ['1,5 kg beef', 2, '3 kg beef'],
    ['1 cup (240 ml) milk', 2, '2 cups (480 ml) milk'],
    ['1 (14 oz) can tomatoes', 2, '2 (14 oz) can tomatoes'],
    ['2 cans (14 oz each) beans', 2, '4 cans (14 oz each) beans'],
    ['1 can (14 oz) beans', 2, '2 cans (14 oz) beans'],
    ['350g/12oz flour', 2, '700g/24oz flour'],
    ['1/2 cup plus 2 tablespoons sugar', 2, '1 cup plus 4 tablespoons sugar'],
    ['about 2 cups flour', 0.5, 'about 1 cup flour'],
    ['Juice of 2 lemons', 2, 'Juice of 4 lemons'],
    ['one egg', 2, '2 egg'],
    ['1/3 cup oil', 0.5, '1/6 cup oil'],
    ['1-inch piece ginger', 2, '1-inch piece ginger'],
    ['salt', 2, 'salt'],
  ]) assert.equal(scaleIngredient(line, f), want);
  assert.equal(scaleServings('Serves 4-6', 2), 'Serves 8–12');
  assert.equal(scaleServings('9x13 pan, 12 servings', 0.5), '9x13 pan, 6 servings');
  assert.equal(scaleServings('one loaf', 2), null);
});

test('pasted text: one paragraph, and an email', () => {
  const a = parseRecipeText('Chicken Tacos. Ingredients: 1 lb chicken, 1 packet taco seasoning, 8 tortillas. Directions: Cook the chicken. Serve in tortillas.');
  assert.equal(a.title, 'Chicken Tacos');
  assert.deepEqual(a.ingredients, ['1 lb chicken', '1 packet taco seasoning', '8 tortillas']);
  assert.deepEqual(a.instructions, ['Cook the chicken. Serve in tortillas.']);
  const b = parseRecipeText('From: Mom\nSubject: Fwd: Banana bread\n\n3 bananas, mashed\n1 c sugar\nMix everything and bake it for 1 hour.\nSent from my iPhone');
  assert.equal(b.title, 'Banana bread');
  assert.deepEqual(b.ingredients, ['3 bananas, mashed', '1 c sugar']);
  assert.deepEqual(b.instructions, ['Mix everything and bake it for 1 hour.']);
});

test('categories are guessed from the name', () => {
  const cats = ['Breakfast', 'Soups & Stews', 'Main Dishes', 'Desserts', 'Breads', 'Salads'].map((name, i) => ({ id: i + 1, name }));
  const guess = (title, suggested_categories) => guessCategories({ title, suggested_categories }, cats).map((id) => cats[id - 1].name);
  assert.deepEqual(guess('Classic Birthday Cake'), ['Desserts']);
  assert.deepEqual(guess('Chicken Pot Pie'), ['Main Dishes']);
  assert.deepEqual(guess('Chicken Noodle Soup'), ['Soups & Stews']);
  assert.deepEqual(guess('Blueberry Pancakes'), ['Breakfast']);
  assert.deepEqual(guess('Mystery', ['Soup']), ['Soups & Stews']);
  assert.deepEqual(guess('Mystery'), []);
});

test('changes between two versions, and tidy website text', () => {
  assert.deepEqual(diffLines(['a', 'b', 'c'], ['a', 'x', 'c']).map((d) => `${d.kind} ${d.text}`), ['same a', 'removed b', 'added x', 'same c']);
  assert.deepEqual(tidyDraft({ ingredients: ['1/2 cup yoghurt (, full fat)', '2 tsp masala ((Note 1))'], instructions: [] }).ingredients, ['1/2 cup yoghurt (full fat)', '2 tsp masala (Note 1)']);
});
