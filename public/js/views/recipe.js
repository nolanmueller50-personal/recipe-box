import { api, esc, toast, modal, confirmDialog, promptDialog, starInput, starsDisplay, recipeImage, formatDate, todayIso, lightbox } from '../ui.js';
import { icon } from '../icons.js';
import { invalidateCategories } from '../state.js';
import { navigate } from '../app.js';
import { diffLines } from '../lib/line-diff.js';
import { stepTimes } from '../lib/step-times.js';
import { startTimer, askTimer } from '../timers.js';
import { planDialog } from './plan.js';
import { scaleIngredient, scaleServings, isHeading, headingText, servingsNumber, formatMinutes, formatQuantity, parseQuantity } from '../lib/recipe-utils.js';

const FACTORS = [0.5, 1, 1.5, 2, 3];
const factorLabel = (f) => (f === 0.5 ? '½×' : f === 1.5 ? '1½×' : `${formatQuantity(f)}×`);
const SCALED_NOTE = 'Amounts written inside the steps are for the original size.';

function sameContent(r) {
  const o = r.original;
  if (!o) return true;
  const norm = (v) => JSON.stringify(v ?? null);
  return ['title', 'description', 'servings', 'prep_minutes', 'cook_minutes', 'total_minutes', 'ingredients', 'instructions']
    .every((k) => norm(o[k] || (Array.isArray(o[k]) ? [] : null)) === norm(r[k] || (Array.isArray(r[k]) ? [] : null)));
}

// The "Edited" note can be hidden for a recipe (remembered on this device).
const HIDE_KEY = 'rb-hide-edited';
function hiddenIds() {
  try { return JSON.parse(localStorage.getItem(HIDE_KEY)) || []; } catch { return []; }
}
const hidden = (id) => hiddenIds().includes(id);
function hide(id) {
  try { localStorage.setItem(HIDE_KEY, JSON.stringify([...new Set([...hiddenIds(), id])])); } catch { /* private browsing */ }
}

function listHtml(items, kind, factor, checked) {
  let n = 0;
  return items.map((line, i) => {
    if (isHeading(line)) return `<li class="list-heading">${esc(headingText(line))}</li>`;
    n++;
    if (kind === 'ing') {
      return `<li><label><input type="checkbox" data-i="${i}" ${checked.has(i) ? 'checked' : ''}><span>${esc(scaleIngredient(line, factor))}</span></label></li>`;
    }
    return `<li class="step ${checked.has(i) ? 'done' : ''}" data-i="${i}" style="counter-set: step ${n}" role="button" tabindex="0" aria-pressed="${checked.has(i)}">${esc(line)}</li>`;
  }).join('');
}

function recipeAsText(r) {
  const lines = [r.title, ''];
  if (r.servings) lines.push(`Servings: ${r.servings}`);
  const t = formatMinutes(r.total_minutes);
  if (t) lines.push(`Total time: ${t}`);
  lines.push('', 'INGREDIENTS');
  for (const i of r.ingredients) lines.push(isHeading(i) ? `\n${i}` : `• ${i}`);
  lines.push('', 'INSTRUCTIONS');
  let n = 0;
  for (const s of r.instructions) lines.push(isHeading(s) ? `\n${s}` : `${++n}. ${s}`);
  if (r.source_url) lines.push('', `Source: ${r.source_url}`);
  return lines.join('\n');
}

export async function renderRecipe({ app, params, query, isCurrent, cook }) {
  const id = Number(params[0]);
  let { recipe: r } = await api(`/api/recipes/${id}`);
  if (!isCurrent()) return;
  document.title = `${r.title} · Recipe Box`;

  const storeKey = `rb-check-${id}`;
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(storeKey) || '{}'); } catch { /* ignore */ }
  // Ticks belong to certain lines, so they are dropped when the recipe has been edited.
  const linesKey = () => JSON.stringify([r.ingredients, r.instructions]);
  const same = saved.lines === linesKey();
  const ingChecked = new Set((same && saved.ing) || []);
  const stepDone = new Set((same && saved.steps) || []);
  let factor = saved.factor || 1;
  const persist = () => sessionStorage.setItem(storeKey, JSON.stringify({ ing: [...ingChecked], steps: [...stepDone], factor, lines: linesKey() }));
  // Opened from the meal plan with an amount, such as twice the recipe.
  const planned = Number(query?.get('x'));
  if (planned > 0 && planned <= 100) { factor = planned; persist(); }
  const clearTicks = () => { ingChecked.clear(); stepDone.clear(); persist(); };

  const draw = () => {
    // Keep notes that were typed but not saved yet when the page is redrawn.
    const oldNotes = app.querySelector('#notes');
    const unsavedNotes = oldNotes && oldNotes.value !== (r.notes || '') ? oldNotes.value : null;
    const servingsText = r.servings
      ? (factor !== 1 && scaleServings(r.servings, factor) ? `${esc(scaleServings(r.servings, factor))} <span class="muted">(was ${esc(r.servings)})</span>` : esc(r.servings))
      : '';
    const facts = [
      r.servings && ['Servings', servingsText],
      r.prep_minutes && ['Prep', esc(formatMinutes(r.prep_minutes))],
      r.cook_minutes && ['Cook', esc(formatMinutes(r.cook_minutes))],
      r.total_minutes && ['Total', esc(formatMinutes(r.total_minutes))],
    ].filter(Boolean);
    const tweaked = !sameContent(r);
    const avgCook = r.cooks.filter((c) => c.rating).map((c) => c.rating);

    app.className = '';
    app.innerHTML = `
      <a class="back-link no-print" href="#/" data-link>${icon('back')} All recipes</a>
      <div class="recipe-top">
        <div class="recipe-hero">${recipeImage({ ...r, image: r.image || r.scans[0] })}</div>
        <div class="recipe-info">
          ${r.categories.length ? `<div class="cats">${r.categories.map((c) => `<a class="tag" href="#/?category=${c.id}" data-link>${esc(c.name)}</a>`).join('')}</div>` : ''}
          <h1>${esc(r.title)}</h1>
          ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
          <div class="rating-row">
            <span id="stars"></span>
            <button class="btn small fav-btn ${r.favorite ? 'on' : ''}" id="fav" aria-pressed="${r.favorite}">${icon('heart')} ${r.favorite ? 'Favorite' : 'Add to favorites'}</button>
          </div>
          ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div class="fact"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('')}</div>` : ''}
          <div class="action-row">
            <a class="btn primary" href="#/recipe/${id}/cook" data-link>${icon('chef')} Start cooking</a>
            <a class="btn" href="#/recipe/${id}/edit" data-link>${icon('pencil')} Edit</a>
            <button class="btn" id="shop">${icon('cart')} Shopping list</button>
            <button class="btn" id="plan">${icon('calendar')} Plan</button>
            <button class="btn" id="share-link">${icon('share')} Share</button>
            <div class="menu">
              <button class="btn icon" id="more" aria-label="More options" aria-haspopup="true" aria-expanded="false">${icon('dots')}</button>
              <div class="menu-pop" id="more-pop" hidden>
                <button data-act="share">${icon('copy')} Copy recipe as text</button>
                <button data-act="print">${icon('printer')} Print</button>
                <button data-act="copy">${icon('copy')} Make a copy to tweak</button>
                ${r.original ? `<button data-act="original">${icon('history')} View original version</button>` : ''}
                <button data-act="delete" class="danger">${icon('trash')} Delete recipe</button>
              </div>
            </div>
          </div>
          ${tweaked && !hidden(id) ? `<p class="tweak-note no-print">Edited from the original · <button type="button" data-act="original">View</button><button type="button" class="hide" data-act="hideTweak" aria-label="Hide this note" title="Hide">${icon('x')}</button></p>` : ''}
          ${r.source_url ? `<p class="source-line">From <a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source_name || new URL(r.source_url).hostname.replace(/^www\./, ''))}</a></p>` : ''}
        </div>
      </div>


      <div class="recipe-body">
        <section class="card">
          <div class="section-title">
            <h2>Ingredients</h2>
            ${r.ingredients.length ? `<div class="scaler" role="group" aria-label="Scale recipe">${FACTORS.map((f) => `<button type="button" data-f="${f}" class="${f === factor ? 'on' : ''}" aria-pressed="${f === factor}">${factorLabel(f)}</button>`).join('')}<button type="button" data-f="other" class="${FACTORS.includes(factor) ? '' : 'on'}" aria-pressed="${!FACTORS.includes(factor)}" aria-label="Another size">${FACTORS.includes(factor) ? '…' : factorLabel(factor)}</button></div>` : ''}
          </div>
          ${r.ingredients.length ? `<ul class="ing-list">${listHtml(r.ingredients, 'ing', factor, ingChecked)}</ul>` : '<p class="muted">No ingredients yet. <a href="#/recipe/' + id + '/edit" data-link>Add some</a>.</p>'}
        </section>
        <section>
          <div class="section-title"><h2>Instructions</h2>${r.instructions.length ? '<span class="hint no-print">Tap a step to mark it done</span>' : ''}</div>
          ${factor !== 1 && r.instructions.length ? `<p class="hint">${SCALED_NOTE}</p>` : ''}
          ${r.instructions.length ? `<ol class="step-list">${listHtml(r.instructions, 'step', factor, stepDone)}</ol>`
    : r.scans.length ? r.scans.map((s) => `<img class="card-photo" src="${esc(s)}" alt="Photo of the recipe">`).join('') : '<p class="muted">No instructions yet.</p>'}

          ${r.scans.length ? `<div class="card mt"><h3>Original photo${r.scans.length > 1 ? 's' : ''}</h3><div class="scan-thumbs">${r.scans.map((s, i) => `<button type="button" data-scan="${esc(s)}" aria-label="View page ${i + 1}"><img src="${esc(s)}" alt=""></button>`).join('')}</div></div>` : ''}

          <div class="card mt notes-box">
            <div class="section-title"><h2>My notes</h2><span class="save-state" id="note-state"></span></div>
            <textarea id="notes" placeholder="Tips, substitutions, what to change next time…">${esc(r.notes)}</textarea>
          </div>

          <div class="card mt journal">
            <div class="section-title">
              <h2>Cooking journal</h2>
              <button class="btn small primary" id="made" style="margin-left:auto">${icon('chef')} I made this</button>
            </div>
            ${r.cooks.length ? `<p class="muted">Made ${r.cooks.length} time${r.cooks.length > 1 ? 's' : ''}${avgCook.length ? `, average ${(avgCook.reduce((a, b) => a + b, 0) / avgCook.length).toFixed(1)} stars` : ''}.</p>` : '<p class="muted">Keep track of each time you make this: how it turned out and what you\u2019d change.</p>'}
            <div>${r.cooks.map((c) => `
              <div class="journal-entry">
                <div>
                  <div class="when">${esc(formatDate(c.cooked_on))} ${c.rating ? starsDisplay(c.rating, 15) : ''}</div>
                  ${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}
                </div>
                <button class="btn small ghost del" data-del-cook="${c.id}" aria-label="Delete entry">${icon('trash')}</button>
              </div>`).join('')}</div>
          </div>
        </section>
      </div>`;
    bind();
    if (unsavedNotes !== null) {
      const notes = app.querySelector('#notes');
      notes.value = unsavedNotes;
      notes.dispatchEvent(new Event('input')); // schedules the save
    }
  };

  const patch = async (body) => {
    const res = await api(`/api/recipes/${id}`, { method: 'PATCH', body });
    r = res.recipe;
    return r;
  };

  const bind = () => {
    starInput(app.querySelector('#stars'), r.rating, async (v) => {
      try { await patch({ rating: v }); toast(v ? `Rated ${v} star${v > 1 ? 's' : ''}` : 'Rating cleared'); } catch (e) { toast(e.message, { error: true }); }
    });
    app.querySelector('#fav').onclick = async (e) => {
      const btn = e.currentTarget;
      try {
        await patch({ favorite: !r.favorite });
        // Update just the button so nothing else on the page (like notes being typed) is redrawn.
        btn.classList.toggle('on', r.favorite);
        btn.setAttribute('aria-pressed', r.favorite);
        btn.innerHTML = `${icon('heart')} ${r.favorite ? 'Favorite' : 'Add to favorites'}`;
      } catch (ex) { toast(ex.message, { error: true }); }
    };
    app.querySelectorAll('.scaler button').forEach((b) => {
      b.onclick = async () => {
        if (b.dataset.f === 'other') {
          const base = servingsNumber(r.servings);
          const answer = await promptDialog(base
            ? { title: 'How many servings?', label: `This recipe makes: ${r.servings}`, value: formatQuantity(base * factor), confirm: 'Change amounts' }
            : { title: 'How much of the recipe?', label: 'For example 4 for four times, or 1/3 for a third', value: formatQuantity(factor), confirm: 'Change amounts' });
          if (answer == null || !isCurrent()) return;
          const n = parseQuantity(answer)?.qty;
          if (!n || n / (base || 1) > 100) { toast('Please type a number, like 10 or 1/2.', { error: true }); return; }
          factor = n / (base || 1);
        } else factor = Number(b.dataset.f);
        persist();
        draw();
      };
    });
    app.querySelectorAll('.ing-list input[type=checkbox]').forEach((cb) => {
      cb.onchange = () => {
        const i = Number(cb.dataset.i);
        if (cb.checked) ingChecked.add(i); else ingChecked.delete(i);
        persist();
      };
    });
    app.querySelectorAll('.step-list li.step').forEach((li) => {
      const toggle = () => {
        const i = Number(li.dataset.i);
        if (stepDone.has(i)) stepDone.delete(i); else stepDone.add(i);
        li.classList.toggle('done', stepDone.has(i));
        li.setAttribute('aria-pressed', stepDone.has(i));
        persist();
      };
      li.onclick = toggle;
      li.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
    });
    app.querySelectorAll('[data-scan]').forEach((b) => { b.onclick = () => lightbox(b.dataset.scan); });

    // Notes autosave
    const notes = app.querySelector('#notes');
    const noteState = app.querySelector('#note-state');
    let timer;
    let pending = false;
    const saveNotes = async () => {
      pending = false;
      noteState.textContent = 'Saving…';
      try {
        await patch({ notes: notes.value });
        if (isCurrent()) noteState.textContent = 'Saved';
      } catch (e) {
        noteState.textContent = 'Not saved';
        toast(e.message, { error: true });
      }
    };
    notes.addEventListener('input', () => {
      pending = true;
      noteState.textContent = 'Editing…';
      clearTimeout(timer);
      timer = setTimeout(saveNotes, 900);
    });
    notes.addEventListener('blur', () => { if (pending) { clearTimeout(timer); saveNotes(); } });

    // Menu
    const more = app.querySelector('#more');
    const pop = app.querySelector('#more-pop');
    const closeMenu = (e) => {
      if (e && (pop.contains(e.target) || more.contains(e.target))) return;
      pop.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', closeMenu);
    };
    more.onclick = () => {
      pop.hidden = !pop.hidden;
      more.setAttribute('aria-expanded', String(!pop.hidden));
      if (!pop.hidden) setTimeout(() => document.addEventListener('click', closeMenu));
    };
    app.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => { closeMenu(); actions[b.dataset.act](); };
    });

    app.querySelector('#shop').onclick = shoppingDialog;
    app.querySelector('#plan').onclick = () => planDialog(r, factor);
    app.querySelector('#share-link').onclick = shareDialog;
    app.querySelector('#made').onclick = madeDialog;
    app.querySelectorAll('[data-del-cook]').forEach((b) => {
      b.onclick = async () => {
        if (!(await confirmDialog({ title: 'Delete this journal entry?', confirm: 'Delete', danger: true }))) return;
        try { r = (await api(`/api/cooks/${b.dataset.delCook}`, { method: 'DELETE' })).recipe; draw(); } catch (e) { toast(e.message, { error: true }); }
      };
    });
  };

  const changesHtml = (o) => {
    const part = (name, before, after) => {
      const d = diffLines(before, after);
      if (d.every((x) => x.kind === 'same')) return '';
      return `<h4>${name}</h4><ul class="changes">${d.filter((x) => x.kind !== 'same').map((x) => `<li class="${x.kind}"><span class="sr-only">${x.kind === 'added' ? 'Added:' : 'Was:'}</span>${esc(x.text)}</li>`).join('')}</ul>`;
    };
    const small = (label, a, b) => ((a || '') === (b || '') ? [] : [[label, a, b]]);
    const facts = [...small('Name', o.title, r.title), ...small('Description', o.description, r.description), ...small('Servings', o.servings, r.servings),
      ...small('Prep', formatMinutes(o.prep_minutes), formatMinutes(r.prep_minutes)), ...small('Cook', formatMinutes(o.cook_minutes), formatMinutes(r.cook_minutes)),
      ...small('Total', formatMinutes(o.total_minutes), formatMinutes(r.total_minutes))];
    const lines = (k) => facts.filter((f) => f[k]).map((f) => `${f[0]}: ${f[k]}`);
    return part('Details', lines(1), lines(2)) + part('Ingredients', o.ingredients, r.ingredients) + part('Instructions', o.instructions, r.instructions);
  };

  const actions = {
    print: () => window.print(),
    share: async () => {
      const text = recipeAsText(r);
      if (navigator.share) {
        try { await navigator.share({ title: r.title, text }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      try {
        await navigator.clipboard.writeText(text);
        toast('Recipe copied. Paste it into a text or email.');
      } catch {
        const m = modal(`<h2>Copy this recipe</h2><textarea rows="14" readonly>${esc(text)}</textarea><div class="actions"><button class="btn primary" data-close>Done</button></div>`);
        m.el.querySelector('textarea').select();
        m.el.querySelector('[data-close]').onclick = m.close;
      }
    },
    copy: async () => {
      try {
        const { recipe } = await api(`/api/recipes/${id}/duplicate`, { method: 'POST' });
        toast('Copy made. Tweak away!');
        navigate(`/recipe/${recipe.id}/edit`);
      } catch (e) { toast(e.message, { error: true }); }
    },
    hideTweak: () => {
      hide(id);
      app.querySelector('.tweak-note')?.remove();
      toast('Hidden. The original is still in the ⋯ menu.');
    },
    original: () => {
      const o = r.original;
      const m = modal(`
        <h2>Original version</h2>
        <p class="muted">This is the recipe as it was first saved${r.source_name ? ` from ${esc(r.source_name)}` : ''}.</p>
        ${sameContent(r) ? '' : `<div class="changes-box"><h3>What you changed</h3>${changesHtml(o)}</div>`}
        <h3>${esc(o.title)}</h3>
        ${o.servings ? `<p><strong>Servings:</strong> ${esc(o.servings)}</p>` : ''}
        <h3>Ingredients</h3><ul>${(o.ingredients || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
        <h3>Instructions</h3><ol>${(o.instructions || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ol>
        <div class="actions">
          ${sameContent(r) ? '' : `<button class="btn danger" data-restore>Restore original</button>
          <button class="btn" data-set-original>Keep my version as the original</button>`}
          <button class="btn primary" data-close>Close</button>
        </div>`, { wide: true });
      m.el.querySelector('[data-close]').onclick = m.close;
      m.el.querySelector('[data-set-original]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Make your version the original?', message: 'Good for fixing a bad scan. The old original shown here will be replaced for good.', confirm: 'Make it the original' }))) return;
        try {
          r = (await api(`/api/recipes/${id}/set-original`, { method: 'POST' })).recipe;
          m.close();
          draw();
          toast('Your version is now the original');
        } catch (e) { toast(e.message, { error: true }); }
      });
      m.el.querySelector('[data-restore]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Restore the original?', message: 'Your changes to the title, ingredients, instructions, servings and times will be replaced with the original. Your notes, rating and journal stay.', confirm: 'Restore original', danger: true }))) return;
        try {
          const mine = Object.fromEntries(['title', 'description', 'servings', 'prep_minutes', 'cook_minutes', 'total_minutes', 'ingredients', 'instructions'].map((k) => [k, r[k]]));
          r = (await api(`/api/recipes/${id}/restore-original`, { method: 'POST' })).recipe;
          m.close();
          clearTicks();
          draw();
          toast('Original restored', { action: 'Undo', timeout: 10000, onAction: async () => {
            try {
              const back = (await api(`/api/recipes/${id}`, { method: 'PUT', body: mine })).recipe;
              toast('Your version is back');
              if (!isCurrent()) return;
              r = back;
              clearTicks();
              draw();
            } catch (e) { toast(e.message, { error: true }); }
          } });
        } catch (e) { toast(e.message, { error: true }); }
      });
    },
    delete: async () => {
      if (!(await confirmDialog({ title: `Delete “${r.title}”?`, message: 'This recipe, its notes and its cooking journal will be permanently removed.', confirm: 'Delete recipe', danger: true }))) return;
      try {
        await api(`/api/recipes/${id}`, { method: 'DELETE' });
        invalidateCategories();
        sessionStorage.removeItem(storeKey);
        toast('Recipe deleted');
        navigate('/', { replace: true });
      } catch (e) { toast(e.message, { error: true }); }
    },
  };

  const shareDialog = async () => {
    let share;
    try { ({ share } = await api(`/api/recipes/${id}/share`)); } catch (e) { toast(e.message, { error: true }); return; }
    const m = modal('<div class="share-dialog"></div>');
    const box = m.el.querySelector('.share-dialog');
    const show = () => {
      box.innerHTML = share ? `
        <h2>Share “${esc(r.title)}”</h2>
        <p class="muted">Anyone you send this link to can see this recipe and save a copy to their own recipe box. They can't change yours.</p>
        <div class="share-link-row">
          <input id="share-url" type="text" readonly value="${esc(share.url)}" aria-label="Share link">
        </div>
        <label class="check-line"><input type="checkbox" id="share-notes" ${share.include_notes ? 'checked' : ''}> Include my notes</label>
        <div class="actions">
          <button class="btn danger" type="button" id="share-stop">Stop sharing</button>
          <button class="btn" type="button" id="share-copy">${icon('copy')} Copy link</button>
          ${navigator.share ? `<button class="btn primary" type="button" id="share-send">${icon('share')} Send…</button>` : ''}
          <button class="btn ${navigator.share ? '' : 'primary'}" type="button" data-close>Done</button>
        </div>` : `
        <h2>Share “${esc(r.title)}”</h2>
        <p class="muted">Make a private link to this recipe. Send it by text or email. The person can view the recipe and save a copy to their own recipe box, even if they don't have an account yet.</p>
        <label class="check-line"><input type="checkbox" id="share-notes"> Include my notes</label>
        <div class="actions">
          <button class="btn" type="button" data-close>Cancel</button>
          <button class="btn primary" type="button" id="share-make">${icon('share')} Create link</button>
        </div>`;
      box.querySelector('[data-close]').onclick = m.close;
      const notesBox = box.querySelector('#share-notes');
      const save = async (btn) => {
        btn?.classList.add('loading');
        try { ({ share } = await api(`/api/recipes/${id}/share`, { method: 'POST', body: { include_notes: notesBox.checked } })); }
        catch (e) { toast(e.message, { error: true }); }
        btn?.classList.remove('loading');
      };
      box.querySelector('#share-make')?.addEventListener('click', async (e) => { await save(e.currentTarget); show(); });
      if (!share) return;
      notesBox.onchange = async () => { await save(); toast(share.include_notes ? 'Your notes are included' : 'Your notes are not included'); };
      const url = box.querySelector('#share-url');
      url.onfocus = () => url.select();
      box.querySelector('#share-copy').onclick = async () => {
        try { await navigator.clipboard.writeText(share.url); toast('Link copied. Paste it into a text or email.'); }
        catch { url.focus(); url.select(); toast('Press Ctrl+C (or long-press) to copy the link.'); }
      };
      box.querySelector('#share-send')?.addEventListener('click', async () => {
        try { await navigator.share({ title: r.title, text: `Here's a recipe for ${r.title}:`, url: share.url }); } catch { /* cancelled */ }
      });
      box.querySelector('#share-stop').onclick = async () => {
        if (!(await confirmDialog({ title: 'Stop sharing?', message: 'The link will stop working. Copies people already saved stay in their recipe boxes.', confirm: 'Stop sharing', danger: true }))) return;
        try { await api(`/api/recipes/${id}/share`, { method: 'DELETE' }); share = null; toast('Sharing stopped'); m.close(); }
        catch (e) { toast(e.message, { error: true }); }
      };
    };
    show();
  };

  const shoppingDialog = () => {
    const items = r.ingredients.map((line, i) => ({ i, line, text: scaleIngredient(line, factor) })).filter((x) => !isHeading(x.line));
    if (!items.length) { toast('This recipe has no ingredients to add.'); return; }
    const m = modal(`
      <h2>Add to shopping list</h2>
      <p class="muted">Uncheck anything you already have.${factor !== 1 ? ` Amounts are for ${factorLabel(factor)} the recipe.` : ''}</p>
      <ul class="shop-list">${items.map((x) => `<li><label><input type="checkbox" checked data-text="${esc(x.text)}"><span class="t">${esc(x.text)}</span></label></li>`).join('')}</ul>
      <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-add>${icon('cart')} Add to list</button></div>`);
    m.el.querySelector('[data-close]').onclick = m.close;
    m.el.querySelector('[data-add]').onclick = async () => {
      const chosen = [...m.el.querySelectorAll('input:checked')].map((c) => c.dataset.text);
      if (!chosen.length) { m.close(); return; }
      try {
        await api('/api/shopping', { method: 'POST', body: { items: chosen, recipe_id: id } });
        m.close();
        toast(`Added ${chosen.length} item${chosen.length > 1 ? 's' : ''} to your shopping list`, { action: 'View list', onAction: () => navigate('/shopping') });
      } catch (e) { toast(e.message, { error: true }); }
    };
  };

  const madeDialog = () => {
    let rating = 0;
    const m = modal(`
      <form>
        <h2>How did it turn out?</h2>
        <div class="field"><label for="cook-date">When did you make it?</label><input id="cook-date" type="date" value="${todayIso()}" max="${todayIso()}"></div>
        <div class="field"><span class="label">Rating for this time</span><span id="cook-stars"></span></div>
        <div class="field"><label for="cook-note">Notes <span class="muted">(optional)</span></label>
          <textarea id="cook-note" rows="3" placeholder="e.g. Used less salt. Family loved it. Needs 10 more minutes in our oven."></textarea></div>
        <div class="actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>
      </form>`);
    starInput(m.el.querySelector('#cook-stars'), 0, (v) => { rating = v; });
    m.el.querySelector('[data-close]').onclick = m.close;
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        r = (await api(`/api/recipes/${id}/cooks`, {
          method: 'POST',
          body: { cooked_on: m.el.querySelector('#cook-date').value, rating, note: m.el.querySelector('#cook-note').value },
        })).recipe;
        // Use the latest rating as the recipe's rating if it doesn't have one yet.
        if (rating && !r.rating) await patch({ rating });
        m.close();
        draw();
        toast('Added to your cooking journal');
      } catch (ex) { toast(ex.message, { error: true }); }
    };
  };

  draw();
  if (cook) openCookMode(r, factor, () => navigate(`/recipe/${id}`, { replace: true }));
}

// ---------------- cook mode ----------------
function openCookMode(r, factor, onClose) {
  const steps = [];
  let heading = '';
  for (const s of r.instructions) {
    if (isHeading(s)) { heading = headingText(s); continue; }
    steps.push({ text: s, heading });
  }
  let idx = 0;
  let wakeLock = null;
  const el = document.createElement('div');
  el.className = 'cook-mode';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Cooking mode');
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';

  const lock = async () => {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  };
  const onVis = () => { if (document.visibilityState === 'visible' && el.isConnected) lock(); };
  document.addEventListener('visibilitychange', onVis);
  lock();

  const close = () => {
    el.remove();
    document.body.style.overflow = '';
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('keydown', onKey);
    wakeLock?.release?.().catch(() => {});
    onClose();
  };

  const draw = () => {
    const step = steps[idx];
    const times = step ? stepTimes(step.text) : [];
    el.innerHTML = `
      <div class="cook-head">
        <button class="btn icon ghost" data-close aria-label="Exit cooking mode">${icon('x')}</button>
        <h2>${esc(r.title)}</h2>
        <button class="btn small" data-set-timer aria-label="Set a timer">${icon('timer')}<span class="wide"> Timer</span></button>
        <button class="btn small" data-ings>${icon('list')} Ingredients</button>
      </div>
      <div class="cook-progress"><div style="width:${steps.length ? ((idx + 1) / steps.length) * 100 : 100}%"></div></div>
      <div class="cook-body">
        <div class="cook-step">
          ${steps.length ? `
            <div class="label">${step.heading ? `${esc(step.heading)} · ` : ''}Step ${idx + 1} of ${steps.length}</div>
            <div class="text">${esc(step.text)}</div>${times.length ? `<div class="step-timers">${times.map((t, i) => `<button type="button" class="btn" data-time="${i}">${icon('timer')} Start ${esc(t.label)} timer</button>`).join('')}</div>` : ''}${factor !== 1 ? `<p class="hint">Making ${factorLabel(factor)}. ${SCALED_NOTE}</p>` : ''}`
    : r.scans.length ? r.scans.map((s) => `<img class="card-photo" src="${esc(s)}" alt="Photo of the recipe">`).join('') : '<div class="text">This recipe has no steps yet.</div>'}
        </div>
      </div>
      <div class="cook-foot">
        <button class="btn" data-prev ${idx === 0 ? 'disabled' : ''}>${icon('back')} Back</button>
        ${idx < steps.length - 1 ? `<button class="btn primary" data-next>Next ${icon('next')}</button>` : `<button class="btn primary" data-close>${icon('check')} Done</button>`}
      </div>`;
    el.querySelectorAll('[data-close]').forEach((b) => { b.onclick = close; });
    el.querySelector('[data-prev]').onclick = () => { if (idx > 0) { idx--; draw(); } };
    el.querySelector('[data-next]')?.addEventListener('click', () => { idx++; draw(); });
    el.querySelector('[data-ings]').onclick = showIngredients;
    el.querySelectorAll('[data-time]').forEach((b) => {
      const t = times[Number(b.dataset.time)];
      b.onclick = () => startTimer(t.seconds, `Step ${idx + 1} · ${r.title}`);
    });
    el.querySelector('[data-set-timer]').onclick = () => askTimer(r.title);
  };

  const showIngredients = () => {
    const panel = document.createElement('div');
    panel.className = 'cook-ings';
    panel.innerHTML = `<div class="panel">
      <div class="section-title"><h2>Ingredients</h2><button class="btn small" data-x style="margin-left:auto">${icon('x')} Close</button></div>
      <ul class="ing-list">${listHtml(r.ingredients, 'ing', factor, new Set())}</ul></div>`;
    panel.onclick = (e) => { if (e.target === panel || e.target.closest('[data-x]')) panel.remove(); };
    el.appendChild(panel);
  };

  const onKey = (e) => {
    if (document.querySelector('.modal-backdrop')) return; // typing in the timer box
    if (e.key === 'Escape') {
      const p = el.querySelector('.cook-ings');
      if (p) p.remove(); else close();
    }
    if (e.key === 'ArrowRight' && idx < steps.length - 1) { idx++; draw(); }
    if (e.key === 'ArrowLeft' && idx > 0) { idx--; draw(); }
  };
  document.addEventListener('keydown', onKey);

  // Swipe left/right to change steps.
  let sx = null;
  el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) < 60 || el.querySelector('.cook-ings')) return;
    if (dx < 0 && idx < steps.length - 1) { idx++; draw(); }
    if (dx > 0 && idx > 0) { idx--; draw(); }
  });

  // Leaving via the browser's back button should also close cook mode.
  const onPop = () => { if (el.isConnected) { el.remove(); document.body.style.overflow = ''; wakeLock?.release?.().catch(() => {}); document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVis); } window.removeEventListener('popstate', onPop); };
  window.addEventListener('popstate', onPop);
  draw();
}
