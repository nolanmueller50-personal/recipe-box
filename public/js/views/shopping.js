import { api, esc, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { combineItems } from '../lib/combine-shopping.js';

const HOW_KEY = 'rb-shop-by';
const savedHow = () => { try { return localStorage.getItem(HOW_KEY) === 'recipe' ? 'recipe' : 'combined'; } catch { return 'combined'; } };

/** "milk, eggs" is two things; "2 onions, diced" is one. */
const splitItems = (text) => text.split(/\d/.test(text) ? /\s*,\s*(?=\d)|\n/ : /\s*,\s*|\n/).map((t) => t.trim()).filter(Boolean);

export async function renderShopping({ app, isCurrent }) {
  document.title = 'Shopping list · Recipe Box';
  let { items } = await api('/api/shopping');
  if (!isCurrent()) return;
  app.className = 'narrow';
  let how = savedHow();

  // Ticks are saved in the background; other changes wait for them so none get lost.
  let ticks = Promise.resolve();
  const change = async (path, options) => { await ticks; return (await api(path, options)).items; };

  const draw = () => {
    const open = items.filter((i) => !i.checked);
    const done = items.filter((i) => i.checked);
    const fromRecipes = items.some((i) => i.recipe_title);
    const combined = how === 'combined' || !fromRecipes;
    // One list with the same ingredient added up, or a list for each recipe.
    const groups = new Map();
    if (combined) { if (open.length) groups.set('', combineItems(open)); }
    else {
      for (const i of open) {
        const key = i.recipe_title || 'Other items';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ text: i.text, items: [i] });
      }
    }
    const inCart = combined ? combineItems(done) : done.map((i) => ({ text: i.text, items: [i] }));
    const from = (g) => {
      if (g.items.length > 1) return g.items.map((i) => `${i.text}${i.recipe_title ? ` (${i.recipe_title})` : ''}`).join(' · ');
      return combined && g.items[0].recipe_title ? g.items[0].recipe_title : '';
    };
    const row = (g) => {
      const { checked } = g.items[0];
      const ids = g.items.map((i) => i.id).join(',');
      return `<li class="${checked ? 'checked' : ''}">
        <label><input type="checkbox" data-id="${ids}" ${checked ? 'checked' : ''}><span class="body"><span class="t">${esc(g.text)}</span>${from(g) ? `<span class="from">${esc(from(g))}</span>` : ''}</span></label>
        <button class="btn small ghost" data-del="${ids}" aria-label="Remove ${esc(g.text)}">${icon('x')}</button></li>`;
    };

    app.innerHTML = `
      <div class="page-head"><h1>Shopping list</h1><span class="spacer"></span>
        ${items.length ? `<button class="btn small" id="share">${icon('share')} Share</button>` : ''}
      </div>
      <form class="shop-add" id="add">
        <input type="text" id="new" placeholder="Add an item, like “milk”" autocomplete="off" aria-label="New item">
        <button class="btn primary" type="submit">${icon('plus')} Add</button>
      </form>
      ${fromRecipes ? `<div class="shop-by" role="group" aria-label="Show the list">
        <button type="button" class="chip ${combined ? 'on' : ''}" data-how="combined" aria-pressed="${combined}">Combined</button>
        <button type="button" class="chip ${combined ? '' : 'on'}" data-how="recipe" aria-pressed="${!combined}">By recipe</button></div>` : ''}
      ${!items.length ? `<div class="empty"><div class="big-icon">${icon('cart')}</div><h2>Your list is empty</h2><p>Open a recipe and tap <strong>Shopping list</strong> to add its ingredients, or type items above.</p></div>` : ''}
      ${[...groups].map(([name, list]) => `${name ? `<div class="shop-group">${esc(name)}</div>` : ''}<ul class="shop-list">${list.map(row).join('')}</ul>`).join('')}
      ${done.length ? `<div class="shop-group" style="color:var(--muted)">In the cart (${inCart.length})</div><ul class="shop-list">${inCart.map(row).join('')}</ul>` : ''}
      ${items.length ? `<div class="row mt">
        ${done.length ? `<button class="btn" id="clear-done">${icon('check')} Clear checked items</button>` : ''}
        <button class="btn danger" id="clear-all">${icon('trash')} Clear whole list</button></div>` : ''}
    `;
    app.querySelector('#add').onsubmit = async (e) => {
      e.preventDefault();
      const input = app.querySelector('#new');
      const text = input.value.trim();
      if (!text) return;
      try {
        items = await change('/api/shopping', { method: 'POST', body: { items: splitItems(text) } });
        draw();
        app.querySelector('#new').focus();
      } catch (ex) { toast(ex.message, { error: true }); }
    };
    app.querySelectorAll('input[data-id]').forEach((cb) => {
      cb.onchange = () => {
        // Show it right away: in a store people tick several things quickly, often on a slow connection.
        const ids = cb.dataset.id.split(',').map(Number);
        const { checked } = cb;
        const mark = (value) => items.filter((i) => ids.includes(i.id)).forEach((i) => { i.checked = value; });
        mark(checked);
        draw();
        const save = api('/api/shopping', { method: 'PATCH', body: { ids, checked } })
          .catch((ex) => { mark(!checked); if (isCurrent()) draw(); toast(ex.message, { error: true }); });
        ticks = Promise.all([ticks, save]);
      };
    });
    app.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        try { items = await change(`/api/shopping?ids=${b.dataset.del}`, { method: 'DELETE' }); draw(); } catch (ex) { toast(ex.message, { error: true }); }
      };
    });
    app.querySelectorAll('[data-how]').forEach((b) => {
      b.onclick = () => {
        how = b.dataset.how;
        try { localStorage.setItem(HOW_KEY, how); } catch { /* private browsing */ }
        draw();
      };
    });
    app.querySelector('#clear-done')?.addEventListener('click', async () => {
      try { items = await change('/api/shopping?checked=1', { method: 'DELETE' }); draw(); } catch (ex) { toast(ex.message, { error: true }); }
    });
    app.querySelector('#clear-all')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Clear the whole list?', confirm: 'Clear list', danger: true }))) return;
      try { items = await change('/api/shopping', { method: 'DELETE' }); draw(); } catch (ex) { toast(ex.message, { error: true }); }
    });
    app.querySelector('#share')?.addEventListener('click', async () => {
      const text = 'Shopping list\n' + [...groups.values()].flat().map((g) => `• ${g.text}`).join('\n');
      if (navigator.share) {
        try { await navigator.share({ title: 'Shopping list', text }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(text); toast('List copied. Paste it into a text message.'); } catch { toast("Couldn't copy the list.", { error: true }); }
    });
  };
  draw();
}
