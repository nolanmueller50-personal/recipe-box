// Add a whole stack of recipe cards at once (#/add/cards). Each photo becomes a recipe.
import { api, esc, toast, confirmDialog, shrinkImage, lightbox } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories, invalidateCategories } from '../state.js';
import { navigate } from '../app.js';
import { guessCategories } from '../lib/categorize.js';

const MAX = 60;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export async function renderCards({ app, isCurrent }) {
  document.title = 'Add a stack of cards · Recipe Box';
  const categories = await loadCategories();
  if (!isCurrent()) return;
  app.className = 'narrow';
  let cards = []; // { file, url, name, back }
  let category = 'auto';
  let read = false;

  const count = () => cards.filter((c) => !c.back).length;
  const guard = () => {
    state.leaveGuard = cards.length ? () => confirmDialog({
      title: 'Leave without saving?', message: "These cards haven't been added to your recipe box yet.",
      confirm: 'Leave', cancel: 'Stay', danger: true,
    }) : null;
  };

  const add = (files) => {
    const room = MAX - cards.length;
    if (files.length > room) toast(`You can add up to ${MAX} photos at a time. Save these, then add more.`, { error: true });
    cards.push(...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file), name: '', back: false })));
    draw();
  };

  const draw = () => {
    guard();
    app.innerHTML = `
      <a class="back-link" href="#/add" data-link>${icon('back')} Add a recipe</a>
      <div class="card">
        <h1>Add a stack of cards</h1>
        <p class="muted">Take or choose a photo of each recipe card. Every photo becomes its own recipe with the photo saved in it, so nothing has to be typed now. Give each one a name so you can find it, and type in the rest whenever you like.</p>
        <div class="row">
          <label class="btn ${cards.length ? '' : 'primary'} photo-read">${icon('image')} ${cards.length ? 'Add more photos' : 'Choose photos'}<input type="file" accept="image/*" multiple data-add aria-label="Choose card photos"></label>
          <label class="btn photo-read">${icon('camera')} Take a photo<input type="file" accept="image/*" capture="environment" data-add aria-label="Take a card photo"></label>
        </div>
      </div>
      ${cards.length ? `
      <div class="card-stack">${cards.map((c, i) => `
        <div class="card stack-item ${c.back ? 'back' : ''}">
          <div class="pics"><button type="button" data-view="${i}" aria-label="View photo ${i + 1}"><img src="${c.url}" alt=""></button></div>
          <div>
            ${c.back ? '<strong>More of the card above</strong>' : `<label class="sr-only" for="name-${i}">Name of recipe ${i + 1}</label><input type="text" id="name-${i}" data-name="${i}" value="${esc(c.name)}" placeholder="${read ? 'Name (or leave it to the reader)' : 'Recipe name'}" maxlength="200" autocomplete="off">`}
            ${i ? `<label class="check-line"><input type="checkbox" data-back="${i}" ${c.back ? 'checked' : ''}> Back of the card above</label>` : ''}
          </div>
          <button type="button" class="btn small ghost" data-rm="${i}" aria-label="Remove photo ${i + 1}">${icon('x')}</button>
        </div>`).join('')}</div>
      <div class="card">
        <div class="field"><label for="cards-cat">Put them in category</label>
          <select id="cards-cat"><option value="auto">Sort them by name for me</option><option value="">No category</option>${categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
        <label class="check-line"><input type="checkbox" id="cards-read" ${read ? 'checked' : ''}> These are printed or typed: read the words too</label>
        <p class="hint">Takes about 10 seconds a photo or more. Handwriting usually can't be read, so leave this off for handwritten cards.</p>
        <div class="sticky-actions"><button type="button" class="btn" id="cards-cancel">Cancel</button><button type="button" class="btn primary" id="cards-save">${icon('check')} Save ${plural(count(), 'recipe')}</button></div>
      </div>` : ''}`;
    app.querySelectorAll('[data-add]').forEach((input) => { input.onchange = () => add([...input.files]); });
    if (!cards.length) return;
    app.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => lightbox(cards[Number(b.dataset.view)].url); });
    const names = [...app.querySelectorAll('[data-name]')];
    names.forEach((el, n) => {
      el.oninput = () => { cards[Number(el.dataset.name)].name = el.value; };
      el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); (names[n + 1] || app.querySelector('#cards-save')).focus(); } };
    });
    app.querySelectorAll('[data-back]').forEach((cb) => { cb.onchange = () => { cards[Number(cb.dataset.back)].back = cb.checked; draw(); }; });
    app.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => {
        URL.revokeObjectURL(cards.splice(Number(b.dataset.rm), 1)[0].url);
        if (cards[0]) cards[0].back = false;
        draw();
      };
    });
    const cat = app.querySelector('#cards-cat');
    cat.value = category;
    cat.onchange = () => { category = cat.value; };
    app.querySelector('#cards-read').onchange = (e) => { read = e.target.checked; draw(); };
    app.querySelector('#cards-cancel').onclick = () => navigate('/add');
    app.querySelector('#cards-save').onclick = save;
  };

  const save = async () => {
    // Front and back belong to the same recipe.
    const groups = [];
    for (const c of cards) if (c.back) groups[groups.length - 1].push(c); else groups.push([c]);
    const unnamed = groups.filter((g) => !g[0].name.trim()).length;
    if (unnamed && !read && !(await confirmDialog({
      title: `${plural(unnamed, 'card')} without a name`, message: 'They will be saved as "Recipe card" with a number. You can name them later with Edit.', confirm: 'Save anyway', cancel: 'Go back',
    }))) return;
    if (!isCurrent()) return;
    state.leaveGuard = () => confirmDialog({
      title: 'Stop saving?', message: "Cards are still being saved. If you leave, the rest won't be added.",
      confirm: 'Stop and leave', cancel: 'Keep saving', danger: true,
    });
    app.innerHTML = '<div class="card"><div class="working"><div class="spinner" aria-hidden="true"></div><h2>Saving your cards…</h2><p id="cards-at" role="status"></p></div></div>';
    const failed = [];
    let done = 0;
    let blank = 0;
    for (const [n, group] of groups.entries()) {
      const at = `Card ${n + 1} of ${groups.length}`;
      const say = (t) => { const el = app.querySelector('#cards-at'); if (el) el.textContent = t; };
      say(at);
      try {
        let draft = {};
        let scans = [];
        const small = [];
        for (const c of group) small.push(await shrinkImage(c.file, 2200, 0.88));
        if (read) {
          const form = new FormData();
          for (const c of group) form.append('images', await shrinkImage(c.file, 3200, 0.92), 'page.jpg');
          small.forEach((b) => form.append('scans', b, 'page.jpg'));
          const res = await api('/api/import/photos', { method: 'POST', form, onProgress: (m) => say(`${at}: ${m}`) });
          [draft] = res.drafts;
          scans = draft.scans;
        } else {
          for (const b of small) {
            const form = new FormData();
            form.append('image', b, 'photo.jpg');
            scans.push((await api('/api/uploads', { method: 'POST', form })).path);
          }
        }
        const title = group[0].name.trim() || draft.title || `Recipe card ${++blank}`;
        const body = { ...draft, title, scans, image: null, source_type: 'photo' };
        body.category_ids = category === 'auto' ? guessCategories(body, categories) : category ? [Number(category)] : [];
        await api('/api/recipes', { method: 'POST', body });
        done++;
      } catch (e) {
        if (e.status === 401) return;
        failed.push({ group, message: e.message });
      }
      if (!isCurrent()) return;
    }
    invalidateCategories();
    toast(`Added ${plural(done, 'recipe')}`);
    if (!failed.length) {
      cards.forEach((c) => URL.revokeObjectURL(c.url));
      state.leaveGuard = null;
      state.library.sort = 'newest';
      navigate('/', { replace: true });
      return;
    }
    // Keep the ones that didn't work so they can be tried again.
    cards = failed.flatMap((f) => f.group);
    draw();
    toast(`${plural(failed.length, 'card')} couldn't be saved: ${failed[0].message} They're still here to try again.`, { error: true });
  };

  draw();
}
