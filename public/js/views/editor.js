import { api, esc, toast, confirmDialog, promptDialog, uploadImage, shrinkImage, lightbox, modal } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories, invalidateCategories } from '../state.js';
import { navigate } from '../app.js';
import { cropPhoto } from '../crop.js';
import { guessCategories } from '../lib/categorize.js';

/** Ask what to do with text that is already in the box. Resolves to 'replace', 'add' or null. */
function replaceOrAdd(section) {
  return new Promise((resolve) => {
    let answer = null;
    const m = modal(`<h2>Replace the ${section}?</h2>
      <p>There are already ${section} here. Replace them with what we read from the photo, or add to the end?</p>
      <div class="actions"><button class="btn" data-a="">Cancel</button><button class="btn" data-a="add">Add to the end</button><button class="btn primary" data-a="replace">Replace</button></div>`,
    { onClose: () => resolve(answer) });
    m.el.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => { answer = b.dataset.a || null; m.close(); }; });
  });
}

export async function renderEditor({ app, params, isCurrent, fresh }) {
  const editingId = params?.[0] ? Number(params[0]) : null;
  let recipe;
  let extra = {};
  if (editingId) {
    recipe = (await api(`/api/recipes/${editingId}`)).recipe;
  } else if (fresh) {
    recipe = { title: '', ingredients: [], instructions: [], scans: [], source_type: 'manual' };
  } else {
    if (!state.draft) return navigate('/add', { replace: true, force: true });
    recipe = state.draft;
    extra = { warning: recipe.warning, ocr_text: recipe.ocr_text };
  }
  const categories = await loadCategories();
  if (!isCurrent()) return;
  document.title = `${editingId ? 'Edit' : 'New'} recipe · Recipe Box`;

  let selected = new Set(editingId ? recipe.categories.map((c) => c.id) : fresh ? [] : guessCategories(recipe, categories));
  let image = recipe.image || null;
  const scans = recipe.scans || [];
  let dirty = !editingId && !fresh; // imported drafts are unsaved work

  app.className = 'narrow';
  app.innerHTML = `
    <aside class="typing-photo" id="typing-photo" aria-label="Photo of the recipe" hidden></aside>
    ${editingId ? `<a class="back-link" href="#/recipe/${editingId}" data-link>${icon('back')} Back to recipe</a>` : ''}
    <form class="card" id="f" novalidate>
      <h1>${editingId ? 'Edit recipe' : fresh ? 'New recipe' : 'Check your recipe'}</h1>
      ${!editingId && !fresh ? '<p class="muted">Here is what we found. Fix anything that looks off, then save it to your recipe box.</p>' : ''}
      ${extra.warning ? `<div class="notice">${icon('alert')}<div>${esc(extra.warning)}</div></div>` : ''}
      <div class="notice info" id="have-it" hidden></div>
      <div class="field" id="scans"></div>
      ${extra.ocr_text ? `<details class="raw-text"><summary>Show the text we read from the photo</summary><pre>${esc(extra.ocr_text)}</pre></details>` : ''}
      <div class="error-box" hidden></div>

      <div class="field">
        <label for="title">Recipe name</label>
        <input id="title" type="text" value="${esc(recipe.title)}" placeholder="e.g. Grandma's Chili" required maxlength="200">
      </div>

      <div class="field">
        <span class="label">Picture</span>
        <div class="editor-image">
          <div class="preview" id="img-preview"></div>
          <div class="row">
            <label class="btn small" style="position:relative">${icon('upload')} ${'Upload picture'}<input type="file" accept="image/*" id="img-file" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label>
            <button type="button" class="btn small" id="use-scan" hidden>${icon('image')} Use scanned photo</button>
            <button type="button" class="btn small ghost" id="img-remove">${icon('trash')} Remove</button>
          </div>
        </div>
      </div>

      <div class="field">
        <label for="description">Short description <span class="muted">(optional)</span></label>
        <textarea id="description" rows="2" style="min-height:70px" maxlength="5000">${esc(recipe.description || '')}</textarea>
      </div>

      <div class="field">
        <span class="label">Categories</span>
        <div class="cat-picker" id="cats"></div>
      </div>

      <div class="grid-3">
        <div class="field"><label for="servings">Servings</label><input id="servings" type="text" value="${esc(recipe.servings || '')}" placeholder="e.g. 4, or 24 cookies"></div>
        <div class="field"><label for="prep">Prep time (min)</label><input id="prep" type="number" min="0" inputmode="numeric" value="${recipe.prep_minutes ?? ''}"></div>
        <div class="field"><label for="cook">Cook time (min)</label><input id="cook" type="number" min="0" inputmode="numeric" value="${recipe.cook_minutes ?? ''}"></div>
      </div>
      <div class="field" style="max-width:220px"><label for="total">Total time (min)</label><input id="total" type="number" min="0" inputmode="numeric" value="${recipe.total_minutes ?? ''}" placeholder="Prep + cook"></div>

      <div class="field">
        <div class="label-row"><label class="label" for="ingredients">Ingredients</label><label class="btn small photo-read">${icon('camera')} Read from a photo<input type="file" accept="image/*" multiple data-read="ingredients" aria-label="Read ingredients from a photo"></label></div>
        <p class="hint">One ingredient per line. A line ending with a colon, like <em>For the frosting:</em>, becomes a heading.</p>
        <textarea id="ingredients" rows="10">${esc((recipe.ingredients || []).join('\n'))}</textarea>
      </div>

      <div class="field">
        <div class="label-row"><label class="label" for="instructions">Instructions</label><label class="btn small photo-read">${icon('camera')} Read from a photo<input type="file" accept="image/*" multiple data-read="instructions" aria-label="Read instructions from a photo"></label></div>
        <p class="hint">One step per line.</p>
        <textarea id="instructions" rows="12">${esc((recipe.instructions || []).join('\n'))}</textarea>
      </div>

      <div class="field">
        <label for="notes">My notes <span class="muted">(optional)</span></label>
        <textarea id="notes" rows="3" placeholder="Tips, substitutions, what to change next time…">${esc(recipe.notes || '')}</textarea>
      </div>

      <div class="field">
        <label for="source">Where it came from <span class="muted">(optional link)</span></label>
        <input id="source" type="url" value="${esc(recipe.source_url || '')}" placeholder="https://">
      </div>

      <div class="sticky-actions">
        <button type="button" class="btn" id="cancel">Cancel</button>
        <button type="submit" class="btn primary" id="save">${icon('check')} ${editingId ? 'Save changes' : 'Save recipe'}</button>
      </div>
    </form>`;

  const form = app.querySelector('#f');
  const err = form.querySelector('.error-box');
  const $ = (s) => form.querySelector(s);

  const drawImage = () => {
    $('#img-preview').innerHTML = image ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer">` : icon('image');
    $('#img-remove').hidden = !image;
  };
  drawImage();

  const drawCats = () => {
    $('#cats').innerHTML = categories.map((c) => `<button type="button" class="chip ${selected.has(c.id) ? 'on' : ''}" data-id="${c.id}" aria-pressed="${selected.has(c.id)}">${selected.has(c.id) ? icon('check') : ''}${esc(c.name)}</button>`).join('')
      + `<button type="button" class="chip" id="new-cat">${icon('plus')} New category</button>`;
    $('#cats').querySelectorAll('[data-id]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.id);
        if (selected.has(id)) selected.delete(id); else selected.add(id);
        dirty = true;
        drawCats();
      };
    });
    $('#new-cat').onclick = async () => {
      const name = await promptDialog({ title: 'New category', label: 'Category name', placeholder: 'e.g. Holiday Favorites', confirm: 'Add category' });
      if (!name) return;
      try {
        const { category } = await api('/api/categories', { method: 'POST', body: { name: name.trim() } });
        invalidateCategories();
        if (!categories.some((c) => c.id === category.id)) categories.push({ ...category, count: 0 });
        categories.sort((a, b) => a.name.localeCompare(b.name));
        selected.add(category.id);
        dirty = true;
        drawCats();
      } catch (e) { toast(e.message, { error: true }); }
    };
  };
  drawCats();

  form.addEventListener('input', () => { dirty = true; });
  // With the photo pinned at the top of a phone, keep the box being typed in below it.
  form.addEventListener('focusin', (e) => {
    if (!/^(TEXTAREA|INPUT)$/.test(e.target.tagName) || !app.classList.contains('with-photo') || innerWidth >= 1000) return;
    setTimeout(() => {
      if (e.target.getBoundingClientRect().top < app.querySelector('#typing-photo').getBoundingClientRect().bottom) e.target.scrollIntoView({ block: 'start' });
    }, 350);
  });

  const drawScans = () => {
    const box = $('#scans');
    $('#use-scan').hidden = !scans.length;
    box.innerHTML = `<span class="label">Photo of the original recipe${scans.length ? '' : ' <span class="muted">(optional)</span>'}</span>
      <div class="scan-thumbs">${scans.map((s, i) => `<span class="scan"><button type="button" data-scan="${esc(s)}" aria-label="View page ${i + 1}"><img src="${esc(s)}" alt=""></button><button type="button" class="rm" data-rm-scan="${i}" aria-label="Remove photo ${i + 1}">${icon('x')}</button></span>`).join('')}</div>
      <div class="row">
        ${scans.length ? `<button type="button" class="btn small" id="show-photo" aria-pressed="${showing}">${icon('image')} ${showing ? 'Hide the photo' : 'See the photo while I type'}</button>` : ''}
        <label class="btn small photo-read">${icon('camera')} Add a photo<input type="file" accept="image/*" multiple id="add-scan" aria-label="Add a photo of the original recipe"></label>
      </div>
      <p class="hint">A recipe card or book page, saved with the recipe so you can always look at the original.</p>`;
    box.querySelectorAll('[data-scan]').forEach((b) => { b.onclick = () => lightbox(b.dataset.scan); });
    box.querySelectorAll('[data-rm-scan]').forEach((b) => {
      b.onclick = async () => {
        if (!(await confirmDialog({ title: 'Remove this photo?', message: 'It is taken off the recipe when you save.', confirm: 'Remove photo', danger: true }))) return;
        scans.splice(Number(b.dataset.rmScan), 1);
        dirty = true;
        drawScans();
      };
    });
    $('#show-photo')?.addEventListener('click', () => { showing = !showing; drawScans(); });
    $('#add-scan').onchange = async (e) => {
      const files = [...e.target.files];
      const label = e.target.closest('label');
      label.classList.add('loading');
      try {
        for (const f of files) {
          if (scans.length >= 20) { toast('A recipe can have up to 20 photos.', { error: true }); break; }
          const form = new FormData();
          form.append('image', await shrinkImage(f, 2200, 0.88), 'photo.jpg');
          scans.push((await api('/api/uploads', { method: 'POST', form })).path);
          dirty = true;
        }
      } catch (ex) { toast(ex.message, { error: true }); }
      if (isCurrent()) drawScans();
    };
    // The photo stays on screen next to (or above) the boxes being typed in.
    const side = app.querySelector('#typing-photo');
    side.hidden = !showing || !scans.length;
    app.classList.toggle('with-photo', !side.hidden);
    if (side.dataset.photos !== scans.join()) {
      side.dataset.photos = scans.join();
      side.innerHTML = scans.map((s) => `<img src="${esc(s)}" alt="">`).join('');
      side.onclick = () => side.classList.toggle('zoomed');
      side.title = 'Click to zoom';
    }
  };
  // Start with the photo showing when there is nothing but a photo.
  let showing = scans.length > 0 && !recipe.ingredients?.length && !recipe.instructions?.length;
  drawScans();

  if (!editingId && !fresh) {
    api('/api/recipes/match?' + new URLSearchParams({ url: recipe.source_url || '', title: recipe.title || '' })).then(({ match }) => {
      const note = app.querySelector('#have-it');
      if (!match || !note || !isCurrent()) return;
      note.innerHTML = `${icon('info')}<div>You already have <strong>${esc(match.title)}</strong> in your recipe box. <a href="#/recipe/${match.id}" data-link>Open it</a>, or save this as another one.</div>`;
      note.hidden = false;
    }).catch(() => {});
  }

  // Fill in one box from a photo of just that part of the recipe.
  form.querySelectorAll('[data-read]').forEach((input) => {
    input.onchange = async () => {
      let files = [...input.files];
      input.value = '';
      if (!files.length) return;
      const section = input.dataset.read;
      if (files.length === 1) {
        const part = await cropPhoto(files[0], { title: `Where are the ${section}?`, hint: `Drag the corners around just the ${section}.`, confirm: 'Read this part' });
        if (!part || !isCurrent()) return;
        files = [part];
      }
      const area = $(`#${section}`);
      const buttons = form.querySelectorAll('.photo-read, #save');
      const label = input.closest('label');
      const text = [...label.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      const idle = text.textContent;
      buttons.forEach((b) => b.classList.add('loading'));
      text.textContent = ' Reading… ';
      const status = document.createElement('p');
      status.className = 'hint';
      status.setAttribute('role', 'status');
      status.textContent = 'Preparing the photo…';
      label.parentElement.after(status);
      try {
        const body = new FormData();
        body.append('section', section);
        for (const f of files) {
          body.append('images', await shrinkImage(f, 3200, 0.92), 'photo.jpg');
          body.append('scans', await shrinkImage(f, 2200, 0.88), 'photo.jpg');
        }
        const res = await api('/api/import/section', { method: 'POST', form: body, onProgress: (m) => { status.textContent = m; } });
        if (!isCurrent()) return;
        const how = area.value.trim() ? await replaceOrAdd(section) : 'replace';
        if (!how || !isCurrent()) return;
        area.value = (how === 'add' ? `${area.value.trimEnd()}\n` : '') + res.lines.join('\n');
        scans.push(...res.scans);
        dirty = true;
        drawScans();
        toast(`Read ${res.lines.length} ${section === 'ingredients' ? 'ingredient' : 'step'}${res.lines.length === 1 ? '' : 's'}. Please check them.`);
      } catch (ex) {
        toast(ex.message, { error: true });
      } finally {
        status.remove();
        text.textContent = idle;
        buttons.forEach((b) => b.classList.remove('loading'));
      }
    };
  });

  $('#img-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const label = e.target.closest('label');
    label.classList.add('loading');
    try {
      image = await uploadImage(file);
      dirty = true;
      drawImage();
    } catch (ex) {
      toast(ex.message, { error: true });
    } finally {
      label.classList.remove('loading');
      e.target.value = '';
    }
  };
  $('#use-scan').addEventListener('click', () => { image = scans[0]; dirty = true; drawImage(); });
  $('#img-remove').onclick = () => { image = null; dirty = true; drawImage(); };

  state.leaveGuard = async () => {
    if (!dirty) return true;
    return confirmDialog({
      title: editingId ? 'Discard your changes?' : 'Leave without saving?',
      message: editingId ? 'Your edits to this recipe will be lost.' : "This recipe hasn't been saved yet.",
      confirm: editingId ? 'Discard changes' : 'Leave without saving',
      cancel: 'Keep editing',
      danger: true,
    });
  };

  $('#cancel').onclick = () => navigate(editingId ? `/recipe/${editingId}` : '/');

  form.onsubmit = async (e) => {
    e.preventDefault();
    err.hidden = true;
    const title = $('#title').value.trim();
    if (!title) {
      err.textContent = 'Please give the recipe a name.';
      err.hidden = false;
      $('#title').focus();
      err.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const lines = (v) => v.split('\n').map((s) => s.trim()).filter(Boolean);
    const body = {
      title,
      description: $('#description').value,
      image,
      scans,
      servings: $('#servings').value,
      prep_minutes: $('#prep').value,
      cook_minutes: $('#cook').value,
      total_minutes: $('#total').value,
      ingredients: lines($('#ingredients').value),
      instructions: lines($('#instructions').value),
      notes: $('#notes').value,
      source_url: $('#source').value.trim(),
      category_ids: [...selected],
    };
    if (!editingId) {
      body.source_name = recipe.source_name || '';
      body.source_type = recipe.source_type || 'manual';
    }
    const btn = $('#save');
    btn.classList.add('loading');
    try {
      const res = editingId
        ? await api(`/api/recipes/${editingId}`, { method: 'PUT', body })
        : await api('/api/recipes', { method: 'POST', body });
      dirty = false;
      state.leaveGuard = null;
      state.draft = null;
      invalidateCategories();
      toast(editingId ? 'Changes saved' : 'Recipe saved');
      navigate(`/recipe/${res.recipe.id}`, { replace: !editingId, force: true });
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.classList.remove('loading');
      err.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };
  if (!recipe.title) $('#title').focus();
}
