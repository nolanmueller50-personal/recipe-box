// The weekly meal planner (#/plan).
import { api, esc, toast, modal, recipeImage, todayIso } from '../ui.js';
import { icon } from '../icons.js';
import { navigate } from '../app.js';
import { scaleIngredient, isHeading, formatQuantity } from '../lib/recipe-utils.js';
import { combineItems } from '../lib/combine-shopping.js';

// Days are kept as "2026-12-28" and counted at noon, so clock changes can't skip one.
const toDate = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const toDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (day, n) => { const d = toDate(day); d.setDate(d.getDate() + n); return toDay(d); };
const show = (day, options) => toDate(day).toLocaleDateString(undefined, options);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

function weekStart(day) {
  let first = 7; // Sunday
  try { const l = new Intl.Locale(navigator.language); first = (l.getWeekInfo?.() || l.weekInfo)?.firstDay || 7; } catch { /* keep Sunday */ }
  return addDays(day, -((toDate(day).getDay() - (first % 7) + 7) % 7));
}
const dayName = (day) => (day === todayIso() ? 'Today' : day === addDays(todayIso(), 1) ? 'Tomorrow' : show(day, { weekday: 'long' }));

const AMOUNTS = [0.5, 1, 1.5, 2, 3, 4];
const amountOptions = (now) => [...new Set([...AMOUNTS, now])].sort((a, b) => a - b).map((f) => `<option value="${f}" ${f === now ? 'selected' : ''}>${f === 1 ? 'The recipe as written' : `${formatQuantity(f)}× the recipe`}</option>`).join('');

/** From a recipe: choose the day to make it. */
export function planDialog(recipe, factor = 1) {
  const today = todayIso();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const m = modal(`<form>
    <h2>When are you making this?</h2>
    <div class="cat-picker">${days.map((d) => `<button type="button" class="chip" data-day="${d}">${esc(d === today ? 'Today' : show(d, { weekday: 'short', day: 'numeric' }))}</button>`).join('')}</div>
    <div class="field mt"><label for="plan-date">Or another day</label><input type="date" id="plan-date" required></div>
    <div class="field"><label for="plan-amount">How much</label><select id="plan-amount">${amountOptions(factor)}</select></div>
    <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Add to meal plan</button></div></form>`);
  const date = m.el.querySelector('#plan-date');
  const mark = () => m.el.querySelectorAll('[data-day]').forEach((b) => { b.classList.toggle('on', b.dataset.day === date.value); b.setAttribute('aria-pressed', b.dataset.day === date.value); });
  m.el.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { date.value = b.dataset.day; mark(); }; });
  date.onchange = mark;
  date.value = today;
  mark();
  m.el.querySelector('[data-close]').onclick = m.close;
  m.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const day = date.value;
    try {
      await api('/api/plan', { method: 'POST', body: { planned_on: day, recipe_id: recipe.id, factor: m.el.querySelector('#plan-amount').value } });
      m.close();
      toast(`Planned for ${show(day, { weekday: 'long', month: 'short', day: 'numeric' })}`, { action: 'View plan', onAction: () => navigate(`/plan?week=${day}`) });
    } catch (ex) { toast(ex.message, { error: true }); }
  };
}

export async function renderPlan({ app, query, isCurrent }) {
  document.title = 'Meal plan · Recipe Box';
  const today = todayIso();
  const start = weekStart(isDay(query.get('week')) ? query.get('week') : today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = days[6];
  let { entries, device } = await api(`/api/plan?from=${start}&to=${end}`);
  if (!isCurrent()) return;
  app.className = 'narrow';

  const refresh = async () => {
    const res = await api(`/api/plan?from=${start}&to=${end}`);
    if (!isCurrent()) return;
    ({ entries, device } = res);
    draw();
  };
  const change = async (path, options) => {
    try { await api(path, options); await refresh(); return true; } catch (ex) { toast(ex.message, { error: true }); return false; }
  };

  const meal = (e) => `<li class="meal">
      ${e.recipe ? `<a href="#/recipe/${e.recipe.id}${e.factor === 1 ? '' : `?x=${e.factor}`}" data-link><span class="thumb">${recipeImage(e.recipe)}</span><span class="t">${esc(e.recipe.title)}${e.factor === 1 ? '' : ` <span class="muted">${esc(formatQuantity(e.factor))}×</span>`}</span></a>`
    : `<span class="words">${esc(e.note)}</span>`}
      <button type="button" class="btn small ghost" data-edit="${e.id}" aria-label="Change ${esc(e.recipe?.title || e.note)}">${icon('dots')}</button></li>`;

  const draw = () => {
    const month = { month: 'short', day: 'numeric' };
    const canShop = entries.some((e) => e.recipe?.ingredients.length);
    app.innerHTML = `
      <div class="page-head"><h1>Meal plan</h1><span class="spacer"></span>
        ${canShop ? `<button type="button" class="btn small primary" id="plan-shop">${icon('cart')} Shop for this week</button>` : ''}</div>
      <div class="week-nav">
        <a class="btn icon" href="#/plan?week=${addDays(start, -7)}" data-link aria-label="Week before">${icon('back')}</a>
        <strong>${esc(show(start, month))} – ${esc(show(end, month))}</strong>
        <a class="btn icon" href="#/plan?week=${addDays(start, 7)}" data-link aria-label="Week after">${icon('next')}</a>
        ${days.includes(today) ? '' : '<a class="btn small ghost" href="#/plan" data-link>This week</a>'}
      </div>
      ${days.map((d) => {
        const list = entries.filter((e) => e.planned_on === d);
        return `<section class="plan-day card ${d === today ? 'today' : ''} ${d < today ? 'past' : ''}" data-date="${d}">
          <div class="plan-head"><h2>${esc(dayName(d))} <span class="muted">${esc(show(d, month))}</span></h2>
            <button type="button" class="btn small" data-add="${d}" aria-label="Add a meal on ${esc(show(d, { weekday: 'long', month: 'long', day: 'numeric' }))}">${icon('plus')} Add</button></div>
          ${list.length ? `<ul class="meals">${list.map(meal).join('')}</ul>` : ''}</section>`;
      }).join('')}
      ${device ? '<p class="hint">Your meal plan is saved on this device only.</p>' : ''}`;
    app.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => pick(b.dataset.add); });
    app.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => edit(entries.find((e) => e.id === Number(b.dataset.edit))); });
    app.querySelector('#plan-shop')?.addEventListener('click', shop);
  };

  /** Choose a recipe for a day, or just type a few words. */
  const pick = (day) => {
    const m = modal(`
      <h2>${esc(show(day, { weekday: 'long', month: 'short', day: 'numeric' }))}</h2>
      <label class="search-box"><span class="sr-only">Find a recipe</span>${icon('search')}<input type="search" id="plan-q" placeholder="Find a recipe, or type “Leftovers”" autocomplete="off" maxlength="200"></label>
      <div id="plan-found" class="plan-found"></div>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button></div>`);
    m.el.querySelector('[data-close]').onclick = m.close;
    const q = m.el.querySelector('#plan-q');
    const found = m.el.querySelector('#plan-found');
    const choose = async (body) => { if (await change('/api/plan', { method: 'POST', body: { planned_on: day, ...body } })) m.close(); };
    let seq = 0;
    const look = async () => {
      const my = ++seq;
      const text = q.value.trim();
      let recipes = [];
      try { ({ recipes } = await api(`/api/recipes?sort=az&q=${encodeURIComponent(text)}`)); } catch (ex) { toast(ex.message, { error: true }); }
      if (my !== seq) return;
      // A name that starts with what was typed comes before one that only has it as an ingredient.
      const t = text.toLowerCase();
      if (t) recipes.sort((a, b) => b.title.toLowerCase().includes(t) - a.title.toLowerCase().includes(t));
      found.innerHTML = `${text ? `<button type="button" class="plan-pick" data-words>${icon('pencil')}<span class="t">Just write “${esc(text)}”</span></button>` : ''}
        ${recipes.slice(0, 50).map((r) => `<button type="button" class="plan-pick" data-recipe="${r.id}"><span class="thumb">${recipeImage(r)}</span><span class="t">${esc(r.title)}</span></button>`).join('')}
        ${recipes.length > 50 ? `<p class="hint">${recipes.length - 50} more. Type part of the name to find them.</p>` : ''}
        ${!recipes.length && !text ? '<p class="muted">You have no recipes yet, but you can type what you are having.</p>' : ''}`;
      found.querySelector('[data-words]')?.addEventListener('click', () => choose({ note: text }));
      found.querySelectorAll('[data-recipe]').forEach((b) => { b.onclick = () => choose({ recipe_id: Number(b.dataset.recipe) }); });
    };
    let timer;
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(look, 150); };
    look();
  };

  const edit = (e) => {
    const m = modal(`<form>
      <h2>${esc(e.recipe?.title || e.note)}</h2>
      <div class="field"><label for="meal-day">Day</label><input type="date" id="meal-day" value="${e.planned_on}" required></div>
      ${e.recipe ? `<div class="field"><label for="meal-amount">How much</label><select id="meal-amount">${amountOptions(e.factor)}</select></div>` : ''}
      <div class="actions"><button type="button" class="btn danger" data-remove>${icon('trash')} Remove</button><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Save</button></div></form>`);
    m.el.querySelector('[data-close]').onclick = m.close;
    m.el.querySelector('[data-remove]').onclick = async () => { if (await change(`/api/plan/${e.id}`, { method: 'DELETE' })) m.close(); };
    m.el.querySelector('form').onsubmit = async (ev) => {
      ev.preventDefault();
      const body = { planned_on: m.el.querySelector('#meal-day').value };
      if (e.recipe) body.factor = m.el.querySelector('#meal-amount').value;
      if (await change(`/api/plan/${e.id}`, { method: 'PATCH', body })) m.close();
    };
  };

  /** Everything the week's recipes need, with the same ingredient added up. */
  const shop = async () => {
    let onList;
    try { onList = new Set((await api('/api/shopping')).items.map((i) => i.recipe_id)); } catch (ex) { toast(ex.message, { error: true }); return; }
    const meals = entries.filter((e) => e.recipe?.ingredients.length).sort((a, b) => a.planned_on.localeCompare(b.planned_on));
    // Days that are over and recipes already on the list start unticked.
    const wanted = new Set(meals.filter((e) => !onList.has(e.recipe.id) && (e.planned_on >= today || end < today)).map((e) => e.id));
    const have = new Set(); // ingredient lines someone unticked
    const m = modal(`<h2>Shop for this week</h2>
      <h3>Meals</h3>
      <ul class="shop-list compact">${meals.map((e) => `<li><label><input type="checkbox" data-meal="${e.id}" ${wanted.has(e.id) ? 'checked' : ''}><span class="body"><span class="t">${esc(e.recipe.title)}${e.factor === 1 ? '' : ` (${esc(formatQuantity(e.factor))}×)`}</span><span class="from">${esc(show(e.planned_on, { weekday: 'long' }))}${onList.has(e.recipe.id) ? ' · already on your list' : ''}</span></span></label></li>`).join('')}</ul>
      <h3 class="mt">What you need</h3><p class="muted">Uncheck anything you already have.</p>
      <ul class="shop-list" id="plan-needs"></ul>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-save>${icon('cart')} Add to list</button></div>`);
    let groups = [];
    const needs = m.el.querySelector('#plan-needs');
    const saveBtn = m.el.querySelector('[data-save]');
    const drawNeeds = () => {
      const lines = meals.filter((e) => wanted.has(e.id)).flatMap((e) => e.recipe.ingredients.filter((l) => !isHeading(l)).map((l, i) => ({ id: `${e.id}-${i}`, text: scaleIngredient(l, e.factor), recipe_id: e.recipe.id })));
      groups = combineItems(lines);
      const on = (g) => !g.items.every((i) => have.has(i.id));
      needs.innerHTML = groups.map((g, n) => `<li><label><input type="checkbox" data-need="${n}" ${on(g) ? 'checked' : ''}><span class="body"><span class="t">${esc(g.text)}</span>${g.items.length > 1 ? `<span class="from">${esc(g.items.map((i) => i.text).join(' · '))}</span>` : ''}</span></label></li>`).join('') || '<li class="muted">Tick a meal above.</li>';
      saveBtn.disabled = !groups.some(on);
      needs.querySelectorAll('[data-need]').forEach((cb) => {
        cb.onchange = () => {
          groups[Number(cb.dataset.need)].items.forEach((i) => (cb.checked ? have.delete(i.id) : have.add(i.id)));
          saveBtn.disabled = !groups.some(on);
        };
      });
    };
    drawNeeds();
    m.el.querySelectorAll('[data-meal]').forEach((cb) => { cb.onchange = () => { const id = Number(cb.dataset.meal); if (cb.checked) wanted.add(id); else wanted.delete(id); drawNeeds(); }; });
    m.el.querySelector('[data-close]').onclick = m.close;
    saveBtn.onclick = async () => {
      const chosen = groups.flatMap((g) => g.items).filter((i) => !have.has(i.id));
      saveBtn.classList.add('loading');
      try {
        await api('/api/shopping', { method: 'POST', body: { entries: chosen.map(({ text, recipe_id }) => ({ text, recipe_id })) } });
        m.close();
        toast('Added to your shopping list', { action: 'View list', onAction: () => navigate('/shopping') });
      } catch (ex) { saveBtn.classList.remove('loading'); toast(ex.message, { error: true }); }
    };
  };

  draw();
}
