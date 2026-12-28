import { api, esc, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';

/** "milk, eggs" is two things; "2 onions, diced" is one. */
const splitItems = (text) => text.split(/\d/.test(text) ? /\s*,\s*(?=\d)|\n/ : /\s*,\s*|\n/).map((t) => t.trim()).filter(Boolean);

export async function renderShopping({ app, isCurrent }) {
  document.title = 'Shopping list · Recipe Box';
  let { items } = await api('/api/shopping');
  if (!isCurrent()) return;
  app.className = 'narrow';

  // Ticks are saved in the background; other changes wait for them so none get lost.
  let ticks = Promise.resolve();
  const change = async (path, options) => { await ticks; return (await api(path, options)).items; };

  const draw = () => {
    const open = items.filter((i) => !i.checked);
    const done = items.filter((i) => i.checked);
    // Group unchecked items by the recipe they came from.
    const groups = new Map();
    for (const i of open) {
      const key = i.recipe_title || 'Other items';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    const row = (i) => `<li class="${i.checked ? 'checked' : ''}">
        <label><input type="checkbox" data-id="${i.id}" ${i.checked ? 'checked' : ''}><span class="t">${esc(i.text)}</span></label>
        <button class="btn small ghost" data-del="${i.id}" aria-label="Remove ${esc(i.text)}">${icon('x')}</button></li>`;

    app.innerHTML = `
      <div class="page-head"><h1>Shopping list</h1><span class="spacer"></span>
        ${items.length ? `<button class="btn small" id="share">${icon('share')} Share</button>` : ''}
      </div>
      <form class="shop-add" id="add">
        <input type="text" id="new" placeholder="Add an item, like “milk”" autocomplete="off" aria-label="New item">
        <button class="btn primary" type="submit">${icon('plus')} Add</button>
      </form>
      ${!items.length ? `<div class="empty"><div class="big-icon">${icon('cart')}</div><h2>Your list is empty</h2><p>Open a recipe and tap <strong>Shopping list</strong> to add its ingredients, or type items above.</p></div>` : ''}
      ${[...groups].map(([name, list]) => `<div class="shop-group">${esc(name)}</div><ul class="shop-list">${list.map(row).join('')}</ul>`).join('')}
      ${done.length ? `<div class="shop-group" style="color:var(--muted)">In the cart (${done.length})</div><ul class="shop-list">${done.map(row).join('')}</ul>` : ''}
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
        const item = items.find((i) => i.id === Number(cb.dataset.id));
        item.checked = cb.checked;
        draw();
        const save = api(`/api/shopping/${item.id}`, { method: 'PATCH', body: { checked: item.checked } })
          .catch((ex) => { item.checked = !item.checked; if (isCurrent()) draw(); toast(ex.message, { error: true }); });
        ticks = Promise.all([ticks, save]);
      };
    });
    app.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        try { items = await change(`/api/shopping/${b.dataset.del}`, { method: 'DELETE' }); draw(); } catch (ex) { toast(ex.message, { error: true }); }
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
      const text = 'Shopping list\n' + items.filter((i) => !i.checked).map((i) => `• ${i.text}`).join('\n');
      if (navigator.share) {
        try { await navigator.share({ title: 'Shopping list', text }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(text); toast('List copied. Paste it into a text message.'); } catch { toast("Couldn't copy the list.", { error: true }); }
    });
  };
  draw();
}
