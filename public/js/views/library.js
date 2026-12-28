import { api, esc, toast, modal, starsDisplay, recipeImage } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories } from '../state.js';
import { formatMinutes } from '../lib/recipe-utils.js';

export async function renderLibrary({ app, query, isCurrent }) {
  document.title = 'My Recipes · Recipe Box';
  const f = state.library;
  if (query.has('category')) { f.category = query.get('category'); f.favorite = false; }
  if (query.get('favorite') === '1') { f.favorite = true; f.category = ''; }

  let categories = await loadCategories(true);
  if (!isCurrent()) return;
  const firstName = esc((state.user?.name || '').split(' ')[0]);

  app.innerHTML = `
    <div class="page-head">
      <h1>${firstName ? `${firstName}'s Recipes` : 'My Recipes'}<span class="count" id="count"></span></h1>
      <span class="spacer"></span>
      <a class="btn small ghost" href="#/family" data-link id="family-link">${icon('user')} Family &amp; friends</a>
      <a class="btn small ghost" href="#/categories" data-link>${icon('tag')} Categories</a>
      <button class="btn small ghost" type="button" id="select">${icon('check')} Select</button>
    </div>
    <div class="toolbar">
      <label class="search-box"><span class="sr-only">Search recipes</span>${icon('search')}
        <input type="search" id="q" placeholder="Search recipes or ingredients…" value="${esc(f.q)}" autocomplete="off"></label>
      <select id="sort" aria-label="Sort by">
        <option value="newest">Newest first</option>
        <option value="az">A to Z</option>
        <option value="rating">Highest rated</option>
        <option value="cooked">Recently cooked</option>
        <option value="updated">Recently edited</option>
        <option value="oldest">Oldest first</option>
      </select>
      ${viewToggleHtml()}
    </div>
    <div class="chips" id="chips" role="toolbar" aria-label="Filter by category"></div>
    <div id="results"><div class="loading-page"><div class="spinner"></div></div></div>
  `;
  const sortEl = app.querySelector('#sort');
  sortEl.value = f.sort;
  if (!sortEl.value) { f.sort = 'newest'; sortEl.value = 'newest'; } // unknown saved value

  let uncategorized = 0;
  const renderChips = () => {
    const chip = (key, label, n, on, extra = '') => `<button type="button" class="chip ${on ? 'on' : ''}" data-key="${esc(key)}" aria-pressed="${on}">${extra}${esc(label)}${n != null ? ` <span class="n">${n}</span>` : ''}</button>`;
    app.querySelector('#chips').innerHTML = [
      chip('', 'All', null, !f.category && !f.favorite),
      chip('fav', 'Favorites', null, f.favorite, icon('heart')),
      ...categories.filter((c) => c.count > 0 || String(c.id) === f.category).map((c) => chip(String(c.id), c.name, c.count, f.category === String(c.id))),
      ...(f.category === 'none' || (uncategorized && categories.some((c) => c.count > 0)) ? [chip('none', 'No category', uncategorized, f.category === 'none')] : []),
    ].join('');
    app.querySelectorAll('#chips .chip').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.key;
        f.favorite = k === 'fav';
        f.category = k === 'fav' ? '' : k;
        history.replaceState({}, '', location.pathname + '#/');
        renderChips();
        load();
      };
    });
  };

  // ---------- choosing many recipes to put in a category ----------
  let picked = null; // Set of recipe ids while selecting
  let shown = [];
  const idOf = (a) => Number(a.getAttribute('href').split('/').pop());
  const results = app.querySelector('#results');
  const selectBtn = app.querySelector('#select');
  const bar = document.createElement('div');
  bar.className = 'select-bar';
  bar.hidden = true;
  app.append(bar);
  const showPicked = () => {
    const on = Boolean(picked);
    results.classList.toggle('picking', on);
    results.querySelectorAll('a[data-link]').forEach((a) => {
      if (!/#\/recipe\/\d+$/.test(a.getAttribute('href'))) return;
      const yes = on && picked.has(idOf(a));
      a.classList.toggle('picked', yes);
      if (on) { a.setAttribute('role', 'checkbox'); a.setAttribute('aria-checked', yes); } else { a.removeAttribute('role'); a.removeAttribute('aria-checked'); }
    });
    selectBtn.innerHTML = on ? `${icon('x')} Stop selecting` : `${icon('check')} Select`;
    bar.hidden = !on;
    if (!on) return;
    const all = shown.length > 0 && shown.every((id) => picked.has(id));
    bar.innerHTML = `<strong role="status">${picked.size ? `${picked.size} selected` : 'Tap recipes to select them'}</strong>
      <button type="button" class="btn small" data-all>${all ? 'Select none' : `Select all ${shown.length}`}</button>
      <button type="button" class="btn small primary" data-change ${picked.size ? '' : 'disabled'}>${icon('tag')} Change category</button>`;
    bar.querySelector('[data-all]').onclick = () => { shown.forEach((id) => (all ? picked.delete(id) : picked.add(id))); showPicked(); };
    bar.querySelector('[data-change]').onclick = changeCategories;
  };
  const stop = () => { picked = null; showPicked(); };
  selectBtn.onclick = () => { if (picked) stop(); else { picked = new Set(); showPicked(); } };
  const pick = (e) => {
    const a = picked && e.target.closest('a[data-link]');
    if (!a || !/#\/recipe\/\d+$/.test(a.getAttribute('href'))) return;
    e.preventDefault();
    const id = idOf(a);
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    showPicked();
  };
  results.addEventListener('click', pick);
  results.addEventListener('keydown', (e) => { if (e.key === ' ') pick(e); });

  const refresh = async () => {
    categories = await loadCategories(true);
    if (!isCurrent()) return;
    renderChips();
    await load();
  };
  const changeCategories = () => {
    const ids = [...picked];
    const n = `${ids.length} recipe${ids.length === 1 ? '' : 's'}`;
    const m = modal(`<form>
      <h2>Change category</h2>
      <div class="field"><label for="bulk-mode">What to do with ${n}</label>
        <select id="bulk-mode"><option value="replace">Move to</option><option value="add">Also add to</option><option value="remove">Take out of</option></select></div>
      <div class="cat-picker chips-wrap" id="bulk-cats">${categories.map((c) => `<button type="button" class="chip" data-cat="${c.id}" aria-pressed="false">${esc(c.name)}</button>`).join('')}</div>
      <div class="field mt"><label for="bulk-new">Or a new category</label><input type="text" id="bulk-new" maxlength="50" autocomplete="off"></div>
      <p class="hint" id="bulk-hint"></p>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Save</button></div></form>`);
    const cats = new Set();
    const mode = m.el.querySelector('#bulk-mode');
    const fresh = m.el.querySelector('#bulk-new');
    const hint = () => {
      fresh.closest('.field').hidden = mode.value === 'remove';
      m.el.querySelector('#bulk-hint').textContent = { replace: 'They leave the categories they are in now.', add: 'They stay in the categories they are in now.', remove: 'The recipes themselves are kept.' }[mode.value];
    };
    hint();
    mode.onchange = hint;
    m.el.querySelectorAll('[data-cat]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.cat);
        if (cats.has(id)) cats.delete(id); else cats.add(id);
        b.classList.toggle('on', cats.has(id));
        b.setAttribute('aria-pressed', cats.has(id));
      };
    });
    m.el.querySelector('[data-close]').onclick = m.close;
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const name = mode.value === 'remove' ? '' : fresh.value.trim();
      if (!cats.size && !name) { toast('Please choose a category.', { error: true }); return; }
      const save = m.el.querySelector('[type=submit]');
      save.classList.add('loading');
      try {
        if (name) cats.add((await api('/api/categories', { method: 'POST', body: { name } })).category.id);
        const { before } = await api('/api/recipes/categories', { method: 'POST', body: { recipe_ids: ids, category_ids: [...cats], mode: mode.value } });
        m.close();
        toast(`Changed ${n}`, { action: 'Undo', timeout: 10000, onAction: async () => {
          try {
            await api('/api/recipes/categories', { method: 'POST', body: { undo: before } });
            toast('Put back the way it was');
            if (isCurrent()) await refresh();
          } catch (ex) { toast(ex.message, { error: true }); }
        } });
        if (!isCurrent()) return;
        stop();
        await refresh();
      } catch (ex) { save.classList.remove('loading'); toast(ex.message, { error: true }); }
    };
  };

  let seq = 0;
  const load = async () => {
    const my = ++seq;
    const params = new URLSearchParams();
    if (f.q) params.set('q', f.q);
    if (f.category) params.set('category', f.category);
    if (f.favorite) params.set('favorite', '1');
    params.set('sort', f.sort);
    const { recipes, total, uncategorized: loose } = await api('/api/recipes?' + params);
    if (my !== seq || !isCurrent()) return;
    if (loose !== uncategorized) { uncategorized = loose; renderChips(); }
    app.querySelector('#count').textContent = total ? `(${total})` : '';
    selectBtn.hidden = !total;
    shown = recipes.map((r) => r.id);
    if (picked) { for (const id of picked) if (!shown.includes(id)) picked.delete(id); showPicked(); }
    const box = app.querySelector('#results');
    if (!total) {
      box.innerHTML = `
        <div class="empty">
          <div class="big-icon">${icon('book')}</div>
          <h2>Your recipe box is empty</h2>
          <p>Add your first recipe by pasting a link, snapping a photo of a recipe card, or typing it in.</p>
          <div class="row" style="justify-content:center">
            <a class="btn primary" href="#/add/link" data-link>${icon('link')} Paste a link</a>
            <a class="btn" href="#/add/photo" data-link>${icon('camera')} Scan a photo</a>
            <a class="btn" href="#/add" data-link>More ways</a>
          </div>
        </div>`;
      return;
    }
    if (!recipes.length) {
      box.innerHTML = `<div class="empty"><h2>No matches</h2><p>${f.q ? `Nothing matches “${esc(f.q)}”.` : 'No recipes here yet.'}</p><button class="btn" id="clear">Show all recipes</button></div>`;
      box.querySelector('#clear').onclick = () => {
        f.q = ''; f.category = ''; f.favorite = false;
        app.querySelector('#q').value = '';
        renderChips();
        load();
      };
      return;
    }
    box.innerHTML = recipesHtml(recipes, { letters: f.sort === 'az' });
    if (picked) showPicked();
  };
  bindViewToggle(app, () => load());

  let timer;
  app.querySelector('#q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { f.q = e.target.value.trim(); load(); }, 200);
  });
  sortEl.onchange = () => {
    f.sort = sortEl.value;
    try { localStorage.setItem('rb-sort', f.sort); } catch { /* private mode */ }
    load();
  };
  renderChips();
  // Let people know when someone added them (without slowing down the page).
  api('/api/friends').then((d) => {
    const n = d.incoming.length;
    const link = app.querySelector('#family-link');
    if (n && link && isCurrent()) link.insertAdjacentHTML('beforeend', ` <span class="badge" title="${n} new">${n}</span>`);
  }).catch(() => {});
  await load();
}

// ---------- grid or list ----------
const VIEW_KEY = 'rb-view';
const VIEWS = ['grid', 'list', 'text'];
export const getView = () => (VIEWS.includes(localStorage.getItem(VIEW_KEY)) ? localStorage.getItem(VIEW_KEY) : 'grid');

export function viewToggleHtml() {
  const v = getView();
  return `<div class="view-toggle" role="group" aria-label="Show recipes as">
    <button type="button" data-view="grid" class="${v === 'grid' ? 'on' : ''}" aria-pressed="${v === 'grid'}" title="Show as cards">${icon('grid')}<span class="sr-only">Cards</span></button>
    <button type="button" data-view="list" class="${v === 'list' ? 'on' : ''}" aria-pressed="${v === 'list'}" title="Show as a list">${icon('list')}<span class="sr-only">List</span></button>
    <button type="button" data-view="text" class="${v === 'text' ? 'on' : ''}" aria-pressed="${v === 'text'}" title="Show names only">${icon('rows')}<span class="sr-only">Names only</span></button>
  </div>`;
}

export function bindViewToggle(root, redraw) {
  root.querySelectorAll('.view-toggle button').forEach((b) => {
    b.onclick = () => {
      localStorage.setItem(VIEW_KEY, b.dataset.view);
      root.querySelectorAll('.view-toggle button').forEach((x) => {
        const on = x.dataset.view === b.dataset.view;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on);
      });
      redraw();
    };
  });
}

/** Recipes as cards or as a compact list. With letters, the list gets A, B, C… headings. */
export function recipesHtml(recipes, { href = (r) => `#/recipe/${r.id}`, letters = false } = {}) {
  const view = getView();
  if (view === 'grid') return `<div class="recipe-grid">${recipes.map((r) => card(r, href(r))).join('')}</div>`;
  let last = '';
  const rows = recipes.map((r) => {
    let head = '';
    if (letters) {
      const ch = (r.title.trim()[0] || '#').toUpperCase();
      const letter = /[A-Z]/.test(ch) ? ch : '#';
      if (letter !== last) { last = letter; head = `<li class="letter" aria-hidden="true">${letter}</li>`; }
    }
    return head + `<li>${view === 'text' ? line(r, href(r)) : row(r, href(r))}</li>`;
  }).join('');
  return `<ul class="recipe-list card ${view === 'text' ? 'text-only' : ''}">${rows}</ul>`;
}

/** Names only: one thin line per recipe. */
function line(r, href) {
  const time = formatMinutes(r.total_minutes || ((r.prep_minutes || 0) + (r.cook_minutes || 0)));
  const extra = [esc(r.categories.slice(0, 2).join(' · ')), time && esc(time)].filter(Boolean).join(' · ');
  return `
  <a class="recipe-line" href="${href}" data-link>
    <span class="title">${esc(r.title)}</span>
    ${extra ? `<span class="extra">${extra}</span>` : ''}
    ${r.favorite ? `<span class="fav" title="Favorite">${icon('heart', 'fill="currentColor"')}</span>` : ''}
    ${r.rating ? `<span class="mini-rating" title="${r.rating} out of 5 stars">${icon('star', 'fill="currentColor"')}${r.rating}</span>` : ''}
  </a>`;
}

function row(r, href) {
  const time = formatMinutes(r.total_minutes || ((r.prep_minutes || 0) + (r.cook_minutes || 0)));
  const meta = [
    esc(r.categories.slice(0, 2).join(' · ')),
    time && `${icon('clock')} ${esc(time)}`,
    r.cook_count && `${icon('chef')} ${r.cook_count}×`,
  ].filter(Boolean);
  return `
  <a class="recipe-row" href="${href}" data-link>
    <span class="thumb">${recipeImage(r)}</span>
    <span class="main">
      <span class="title">${esc(r.title)}</span>
      ${meta.length ? `<span class="meta">${meta.join('<span class="dot">·</span>')}</span>` : ''}
    </span>
    <span class="side">
      ${r.favorite ? `<span class="fav" title="Favorite">${icon('heart', 'fill="currentColor"')}</span>` : ''}
      ${r.rating ? starsDisplay(r.rating, 14) : ''}
    </span>
  </a>`;
}

export function card(r, href = `#/recipe/${r.id}`) {
  const time = formatMinutes(r.total_minutes || ((r.prep_minutes || 0) + (r.cook_minutes || 0)));
  return `
  <a class="recipe-card" href="${href}" data-link>
    <div class="thumb">${recipeImage(r)}${r.favorite ? `<span class="fav" title="Favorite">${icon('heart', 'fill="currentColor"')}</span>` : ''}</div>
    <div class="body">
      <h3>${esc(r.title)}</h3>
      ${r.rating ? starsDisplay(r.rating, 15) : ''}
      <div class="meta">
        ${time ? `<span>${icon('clock')} ${esc(time)}</span>` : ''}
        ${r.cook_count ? `<span title="Times cooked">${icon('chef')} ${r.cook_count}×</span>` : ''}
        ${r.categories[0] ? `<span>${esc(r.categories.slice(0, 2).join(' · '))}</span>` : ''}
      </div>
    </div>
  </a>`;
}
