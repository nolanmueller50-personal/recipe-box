import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuantity, formatQuantity, scaleIngredient, parseDuration, formatMinutes,
  servingsNumber, isHeading, normalizeFractions,
} from '../public/js/lib/recipe-utils.js';

test('normalizeFractions', () => {
  assert.equal(normalizeFractions('1½ cups'), '1 1/2 cups');
  assert.equal(normalizeFractions('¾ tsp'), '3/4 tsp');
  assert.equal(normalizeFractions('1⁄2 cup'), '1/2 cup');
});

test('parseQuantity handles common shapes', () => {
  assert.deepEqual(parseQuantity('2 cups flour'), { qty: 2, qty2: null, rest: ' cups flour' });
  assert.equal(parseQuantity('1 1/2 cups sugar').qty, 1.5);
  assert.equal(parseQuantity('½ tsp salt').qty, 0.5);
  assert.equal(parseQuantity('1½ cups milk').qty, 1.5);
  assert.equal(parseQuantity('0.25 cup oil').qty, 0.25);
  const range = parseQuantity('2-3 cloves garlic');
  assert.equal(range.qty, 2);
  assert.equal(range.qty2, 3);
  assert.equal(parseQuantity('12oz pasta').qty, 12);
  assert.equal(parseQuantity('Salt to taste'), null);
  assert.equal(parseQuantity('1/0 cup'), null);
});

test('formatQuantity uses kitchen fractions', () => {
  assert.equal(formatQuantity(1.5), '1 1/2');
  assert.equal(formatQuantity(0.333), '1/3');
  assert.equal(formatQuantity(0.25), '1/4');
  assert.equal(formatQuantity(2), '2');
  assert.equal(formatQuantity(0.98), '1');
  assert.equal(formatQuantity(12.4), '12 1/2');
  assert.equal(formatQuantity(16), '16');
});

test('scaleIngredient', () => {
  assert.equal(scaleIngredient('2 cups flour', 2), '4 cups flour');
  assert.equal(scaleIngredient('1/2 cup butter', 0.5), '1/4 cup butter');
  assert.equal(scaleIngredient('1 1/2 tsp salt', 2), '3 tsp salt');
  assert.equal(scaleIngredient('2-3 cloves garlic', 2), '4–6 cloves garlic');
  assert.equal(scaleIngredient('Salt to taste', 2), 'Salt to taste');
  assert.equal(scaleIngredient('For the sauce:', 2), 'For the sauce:');
  assert.equal(scaleIngredient('3 eggs', 1), '3 eggs');
  assert.equal(scaleIngredient('1 egg', 1.5), '1 1/2 egg');
});

test('parseDuration', () => {
  assert.equal(parseDuration('PT1H30M'), 90);
  assert.equal(parseDuration('PT45M'), 45);
  assert.equal(parseDuration('P0DT0H20M'), 20);
  assert.equal(parseDuration('PT0S'), null);
  assert.equal(parseDuration('1 hr 15 min'), 75);
  assert.equal(parseDuration('1 hour 15 minutes'), 75);
  assert.equal(parseDuration('1.5 hours'), 90);
  assert.equal(parseDuration('45 mins'), 45);
  assert.equal(parseDuration('30'), 30);
  assert.equal(parseDuration(''), null);
  assert.equal(parseDuration('about a while'), null);
});

test('formatMinutes', () => {
  assert.equal(formatMinutes(95), '1 hr 35 min');
  assert.equal(formatMinutes(60), '1 hr');
  assert.equal(formatMinutes(20), '20 min');
  assert.equal(formatMinutes(0), '');
  assert.equal(formatMinutes(null), '');
});

test('servingsNumber and isHeading', () => {
  assert.equal(servingsNumber('Serves 4-6'), 4);
  assert.equal(servingsNumber('24 cookies'), 24);
  assert.equal(servingsNumber(''), null);
  assert.ok(isHeading('For the frosting:'));
  assert.ok(!isHeading('2 cups: flour'));
  assert.ok(!isHeading('1 cup sugar'));
  assert.ok(!isHeading('Mix well.'));
});
