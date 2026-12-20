import { api, esc, starsDisplay, recipeImage } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories } from '../state.js';
import { formatMinutes } from '../lib/recipe-utils.js';

export async function renderLibrary({ app, query, isCurrent }) {
  document.title = 'My Recipes · Recipe Box';
  const f = state.library;
  if (query.has('category')) { f.category = query.get('category'); f.favorite = false; }
  if (query.get('favorite') === '1') { f.favorite = true; f.category = ''; }

  const categories = await loadCategories(true);
  if (!isCurrent()) return;
  const firstName = esc((state.user?.name || '').split(' ')[0]);

  app.innerHTML = `
    <div class="page-head">
      <h1>${firstName ? `${firstName}'s Recipes` : 'My Recipes'}<span class="count" id="count"></span></h1>
      <span class="spacer"></span>
      <a class="btn small ghost" href="#/family" data-link id="family-link">${icon('user')} Family &amp; friends</a>
      <a class="btn small ghost" href="#/categories" data-link>${icon('tag')} Categories</a>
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
    </div>
    <div class="chips" id="chips" role="toolbar" aria-label="Filter by category"></div>
    <div id="results"><div class="loading-page"><div class="spinner"></div></div></div>
  `;
  const sortEl = app.querySelector('#sort');
  sortEl.value = f.sort;

  const renderChips = () => {
    const chip = (key, label, n, on, extra = '') => `<button type="button" class="chip ${on ? 'on' : ''}" data-key="${esc(key)}" aria-pressed="${on}">${extra}${esc(label)}${n != null ? ` <span class="n">${n}</span>` : ''}</button>`;
    app.querySelector('#chips').innerHTML = [
      chip('', 'All', null, !f.category && !f.favorite),
      chip('fav', 'Favorites', null, f.favorite, icon('heart')),
      ...categories.filter((c) => c.count > 0 || String(c.id) === f.category).map((c) => chip(String(c.id), c.name, c.count, f.category === String(c.id))),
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

  let seq = 0;
  const load = async () => {
    const my = ++seq;
    const params = new URLSearchParams();
    if (f.q) params.set('q', f.q);
    if (f.category) params.set('category', f.category);
    if (f.favorite) params.set('favorite', '1');
    params.set('sort', f.sort);
    const { recipes, total } = await api('/api/recipes?' + params);
    if (my !== seq || !isCurrent()) return;
    app.querySelector('#count').textContent = total ? `(${total})` : '';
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
    box.innerHTML = `<div class="recipe-grid">${recipes.map((r) => card(r)).join('')}</div>`;
  };

  let timer;
  app.querySelector('#q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { f.q = e.target.value.trim(); load(); }, 200);
  });
  sortEl.onchange = () => { f.sort = sortEl.value; load(); };
  renderChips();
  // Let people know when someone added them (without slowing down the page).
  api('/api/friends').then((d) => {
    const n = d.incoming.length;
    const link = app.querySelector('#family-link');
    if (n && link && isCurrent()) link.insertAdjacentHTML('beforeend', ` <span class="badge" title="${n} new">${n}</span>`);
  }).catch(() => {});
  await load();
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
