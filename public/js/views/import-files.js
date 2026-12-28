// Import many recipe documents at once (#/add/files).
import { api, esc, toast, uploadImage, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories, invalidateCategories } from '../state.js';
import { navigate } from '../app.js';
import { guessCategories } from '../lib/categorize.js';
import { isHeading, headingText } from '../lib/recipe-utils.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const previewList = (lines) => lines.map((l) => (isHeading(l) ? `<li class="list-heading">${esc(headingText(l))}</li>` : `<li>${esc(l)}</li>`)).join('');

export async function renderImportFiles({ app, isCurrent }) {
  document.title = 'Import files · Recipe Box';
  app.className = '';

  const pickScreen = () => {
    state.leaveGuard = null;
    app.innerHTML = `
      <a class="back-link" href="#/add" data-link>${icon('back')} Add a recipe</a>
      <div class="page-head"><h1>Import files</h1></div>
      <p class="muted lead">Bring in one recipe document or a whole folder at once: PDFs, Google Docs, Word documents or text files. You'll see what was found before anything is saved.</p>

      <label class="drop-zone card" id="drop">
        <span class="oicon">${icon('upload')}</span>
        <strong>Choose files or a .zip</strong>
        <span class="muted">or drag them here</span>
        <input type="file" id="files" multiple accept=".zip,.pdf,.docx,.txt,.md,application/pdf,application/zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain">
      </label>

      <div class="card mt how-to">
        <h2>From a Google Drive folder</h2>
        <ol>
          <li>Open <a href="https://drive.google.com" target="_blank" rel="noopener">Google Drive</a> on a computer.</li>
          <li>Right-click the folder with the recipes and choose <strong>Download</strong>. Google turns the Google Docs into Word files and saves them in a .zip file. Big folders may come as several .zip files.</li>
          <li>Come back here and choose the .zip file(s). There's no need to unzip them.</li>
        </ol>
        <h2 class="mt">PDFs</h2>
        <p class="muted">A PDF can hold one recipe or a whole cookbook; each recipe is saved separately. Scanned PDFs work too, but take about 10 seconds a page or more, and need a closer check.</p>
        <h2 class="mt">Other files</h2>
        <p class="muted">Word documents (.docx) and text files (.txt) work too. Pick as many as you like. For older .doc files, open them and use <a href="#/add/text" data-link>Paste text</a>, or save them as .docx first.</p>
      </div>`;
    const input = app.querySelector('#files');
    input.onchange = () => { if (input.files.length) read([...input.files]); };
    const drop = app.querySelector('#drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      if (e.dataTransfer.files.length) read([...e.dataTransfer.files]);
    });
  };

  const busy = (text) => {
    app.innerHTML = `
      <div class="page-head"><h1>Import files</h1></div>
      <div class="card"><div class="working"><div class="spinner" aria-hidden="true"></div><h2>Working on it…</h2><p id="busy-text" role="status">${esc(text)}</p></div></div>`;
    return (t) => { const el = app.querySelector('#busy-text'); if (el) el.textContent = t; };
  };

  const read = async (files) => {
    const setText = busy('Getting ready…');
    let result;
    let existing;
    let categories;
    try {
      const { readRecipeFiles } = await import('../file-import.js');
      [result, existing, categories] = await Promise.all([
        readRecipeFiles(files, setText),
        api('/api/recipes').then((d) => new Set(d.recipes.map((r) => r.title.trim().toLowerCase()))),
        loadCategories(),
      ]);
    } catch (e) {
      toast(e.message || "Couldn't read those files.", { error: true });
      pickScreen();
      return;
    }
    if (!isCurrent()) return;
    review(result, existing, categories);
  };

  const review = ({ items, skipped }, existing, categories) => {
    items.forEach((it) => {
      it.duplicate = existing.has(it.draft.title.trim().toLowerCase());
      it.selected = !it.duplicate;
    });
    const count = () => items.filter((i) => i.selected).length;
    state.leaveGuard = async () => count() === 0 || confirmDialog({
      title: 'Leave without importing?', message: "These recipes haven't been added to your recipe box yet.",
      confirm: 'Leave', cancel: 'Stay', danger: true,
    });

    app.innerHTML = `
      <a class="back-link" href="#/add/files" data-link id="start-over">${icon('back')} Choose different files</a>
      <div class="page-head"><h1>Check your recipes</h1></div>
      <p class="muted lead">Found <strong>${items.length}</strong> recipe${items.length === 1 ? '' : 's'}${skipped.length ? `; ${skipped.length} file${skipped.length === 1 ? ' was' : 's were'} skipped` : ''}. Tap a recipe to preview it. You can edit any of them after importing.</p>

      ${items.length ? `
      <div class="card import-controls">
        <div class="row" style="align-items:center;gap:12px;flex-wrap:wrap">
          <label class="check-line" style="margin:0"><input type="checkbox" id="all" ${count() === items.length ? 'checked' : ''}> Select all</label>
          <span class="spacer"></span>
          <label for="cat" class="muted">Put them in category:</label>
          <select id="cat">
            <option value="auto">Sort them for me</option>
            <option value="">No category</option>
            ${categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="import-list" id="list">
        ${items.map((it, i) => `
          <details class="import-item card ${it.problems.length ? 'warn' : ''}">
            <summary>
              <input type="checkbox" data-i="${i}" ${it.selected ? 'checked' : ''} aria-label="Import ${esc(it.draft.title)}">
              ${it.imageBlob ? `<img class="mini" data-img="${i}" alt="">` : `<span class="mini none">${icon('book')}</span>`}
              <span class="t">
                <strong>${esc(it.draft.title)}</strong>
                <span class="muted small">${plural(it.draft.ingredients.length, 'ingredient')} · ${plural(it.draft.instructions.length, 'step')}${it.duplicate ? ' · <span class="dup">Already in your recipe box</span>' : ''}</span>
                ${it.problems.length ? `<span class="small problem">${icon('alert', 'style="width:14px;height:14px;vertical-align:-2px"')} ${esc(it.problems.join(', '))}. The full text will be saved in the notes.</span>` : ''}
              </span>
            </summary>
            <div class="preview">
              <p class="muted small">From ${esc(it.name)}</p>
              ${it.draft.ingredients.length ? `<h3>Ingredients</h3><ul>${previewList(it.draft.ingredients)}</ul>` : ''}
              ${it.draft.instructions.length ? `<h3>Instructions</h3><ol>${previewList(it.draft.instructions)}</ol>` : ''}
              ${it.draft.notes ? `<h3>Notes</h3><p class="pre-line">${esc(it.draft.notes.slice(0, 1500))}${it.draft.notes.length > 1500 ? '…' : ''}</p>` : ''}
            </div>
          </details>`).join('')}
      </div>` : '<div class="empty"><h2>No recipes found</h2><p>None of those files could be read as recipes.</p></div>'}

      ${skipped.length ? `
      <details class="card mt skipped">
        <summary><strong>${skipped.length} file${skipped.length === 1 ? '' : 's'} skipped</strong></summary>
        <ul>${skipped.map((s) => `<li>${esc(s.name)}: <span class="muted">${esc(s.reason)}</span></li>`).join('')}</ul>
      </details>` : ''}

      <div class="sticky-actions import-actions">
        <button class="btn" type="button" id="cancel">Cancel</button>
        <button class="btn primary" type="button" id="go" ${items.length ? '' : 'disabled'}>${icon('download')} Import <span id="n">${count()}</span> recipe${count() === 1 ? '' : 's'}</button>
      </div>`;

    // Thumbnails
    app.querySelectorAll('img[data-img]').forEach((img) => {
      const url = URL.createObjectURL(items[Number(img.dataset.img)].imageBlob);
      img.src = url;
    });
    const updateCount = () => {
      const n = count();
      app.querySelector('#go').innerHTML = `${icon('download')} Import <span id="n">${n}</span> recipe${n === 1 ? '' : 's'}`;
      app.querySelector('#go').disabled = n === 0;
      const all = app.querySelector('#all');
      if (all) { all.checked = n === items.length; all.indeterminate = n > 0 && n < items.length; }
    };
    app.querySelectorAll('input[data-i]').forEach((cb) => {
      cb.addEventListener('click', (e) => e.stopPropagation()); // don't open the preview
      cb.onchange = () => { items[Number(cb.dataset.i)].selected = cb.checked; updateCount(); };
    });
    app.querySelector('#all')?.addEventListener('change', (e) => {
      items.forEach((it) => { it.selected = e.target.checked; });
      app.querySelectorAll('input[data-i]').forEach((cb) => { cb.checked = e.target.checked; });
      updateCount();
    });
    updateCount();
    app.querySelector('#cancel').onclick = () => navigate('/add');
    app.querySelector('#start-over').onclick = (e) => { e.preventDefault(); e.stopPropagation(); state.leaveGuard = null; pickScreen(); };
    app.querySelector('#go').onclick = () => save(items.filter((i) => i.selected), app.querySelector('#cat')?.value, categories);
  };

  const save = async (chosen, categoryId, categories) => {
    state.leaveGuard = async () => confirmDialog({
      title: 'Stop importing?', message: "Recipes are still being imported. If you leave, the rest won't be imported.",
      confirm: 'Stop and leave', cancel: 'Keep importing', danger: true,
    });
    const setText = busy(`Importing 1 of ${chosen.length}…`);
    const failed = [];
    let done = 0;
    for (const [i, it] of chosen.entries()) {
      setText(`Importing ${i + 1} of ${chosen.length}: ${it.draft.title}`);
      try {
        let image = null;
        if (it.imageBlob) {
          // Upload the picture first; the recipe then points to it.
          try { image = await uploadImage(it.imageBlob); } catch { image = null; }
        }
        const scans = [];
        for (const b of it.scanBlobs || []) {
          try { scans.push(await uploadImage(b)); } catch { /* save without that page */ }
        }
        await api('/api/recipes', {
          method: 'POST',
          body: { ...it.draft, source_type: 'text', image, scans, category_ids: categoryId === 'auto' ? guessCategories(it.draft, categories) : categoryId ? [Number(categoryId)] : [] },
        });
        done++;
      } catch (e) {
        if (e.status === 401) return;
        failed.push(`${it.draft.title}: ${e.message}`);
      }
      if (!isCurrent()) return;
    }
    state.leaveGuard = null;
    invalidateCategories();
    app.innerHTML = `
      <div class="page-head"><h1>${done ? 'All done!' : 'Nothing was imported'}</h1></div>
      <div class="card">
        <p><strong>${done}</strong> recipe${done === 1 ? ' was' : 's were'} added to your recipe box.</p>
        ${failed.length ? `<div class="error-box"><strong>${failed.length} couldn't be imported:</strong><ul>${failed.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
        <p class="muted">Recipes marked as missing ingredients or steps have the full original text in their notes, so you can fix them up with Edit.</p>
        <div class="row mt">
          <a class="btn primary" href="#/" data-link>${icon('book')} See my recipes</a>
          <a class="btn" href="#/add/files" data-link id="more">Import more files</a>
        </div>
      </div>`;
    app.querySelector('#more').onclick = (e) => { e.preventDefault(); pickScreen(); };
    toast(`Imported ${done} recipe${done === 1 ? '' : 's'}`);
  };

  pickScreen();
}
