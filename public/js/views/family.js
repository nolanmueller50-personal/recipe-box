// Family & friends: add each other by email, then browse each other's recipes.
import { api, esc, toast, confirmDialog } from '../ui.js';
import { icon } from '../icons.js';
import { navigate } from '../app.js';
import { siteBase } from '../backend.js';
import { recipesHtml, viewToggleHtml, bindViewToggle } from './library.js';
import { readonlyRecipeHtml } from './shared.js';

const who = (p) => (p.name ? `${esc(p.name)} <span class="muted">${esc(p.email)}</span>` : esc(p.email));

export async function renderFamily({ app, isCurrent }) {
  document.title = 'Family & friends · Recipe Box';
  let data = await api('/api/friends');
  if (!isCurrent()) return;

  const draw = () => {
    app.innerHTML = `
      <a class="back-link" href="#/" data-link>${icon('back')} All recipes</a>
      <div class="page-head"><h1>Family &amp; friends</h1></div>
      <p class="muted lead">Add someone by their email. Once you've <strong>both</strong> added each other, you can each browse the other's recipes and save copies of the ones you like. Your private notes and cooking journal are never shown.</p>

      <form class="card add-friend" id="add-form" novalidate>
        <label for="friend-email"><strong>Add someone</strong></label>
        <div class="inline-form">
          <input id="friend-email" type="email" inputmode="email" autocomplete="off" placeholder="Their email address" required>
          <button class="btn primary" type="submit">${icon('plus')} Add</button>
        </div>
        <div class="error-box" hidden></div>
      </form>

      ${data.incoming.length ? `
      <section class="mt">
        <h2>Added you</h2>
        <div class="people">${data.incoming.map((p) => `
          <div class="person card">
            <div class="who">${who(p)}<div class="muted small">Add them back to see each other's recipes.</div></div>
            <button class="btn primary small" data-add="${esc(p.email)}">${icon('plus')} Add back</button>
          </div>`).join('')}</div>
      </section>` : ''}

      <section class="mt">
        <h2>Your family &amp; friends</h2>
        ${data.friends.length ? `<div class="people">${data.friends.map((p) => `
          <div class="person card">
            <a class="who" href="#/family/${p.id}" data-link>${who(p)}<div class="muted small">${p.recipe_count} recipe${p.recipe_count === 1 ? '' : 's'}</div></a>
            <a class="btn small primary" href="#/family/${p.id}" data-link>${icon('book')} See recipes</a>
            <button class="btn small ghost" data-remove="${esc(p.email)}" data-name="${esc(p.name || p.email)}" aria-label="Remove ${esc(p.name || p.email)}">${icon('trash')}</button>
          </div>`).join('')}</div>`
        : '<p class="muted">No one yet. Add someone above, and ask them to add you back.</p>'}
      </section>

      ${data.waiting.length ? `
      <section class="mt">
        <h2>Waiting for them to add you back</h2>
        <div class="people">${data.waiting.map((p) => `
          <div class="person card">
            <div class="who">${esc(p.email)}<div class="muted small">They'll see your name under "Added you" when they sign in. No account yet? Send them the website.</div></div>
            <button class="btn small" data-invite>${icon('share')} Invite</button>
            <button class="btn small ghost" data-cancel="${esc(p.email)}" aria-label="Cancel ${esc(p.email)}">${icon('trash')}</button>
          </div>`).join('')}</div>
      </section>` : ''}`;
    bind();
  };

  const update = async (fn, btn) => {
    btn?.classList.add('loading');
    try { data = await fn(); draw(); return true; } catch (e) { toast(e.message, { error: true }); btn?.classList.remove('loading'); return false; }
  };

  const bind = () => {
    const form = app.querySelector('#add-form');
    const input = form.querySelector('#friend-email');
    const err = form.querySelector('.error-box');
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.hidden = true;
      const btn = form.querySelector('button[type=submit]');
      btn.classList.add('loading');
      try {
        data = await api('/api/friends', { method: 'POST', body: { email: input.value.trim() } });
        const added = input.value.trim().toLowerCase();
        draw();
        const nowFriend = data.friends.find((f) => f.email === added);
        toast(nowFriend ? `You and ${nowFriend.name || added} can now see each other's recipes` : `Added ${added}. Ask them to add you back.`);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        btn.classList.remove('loading');
      }
    };
    app.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = async () => {
        if (await update(() => api('/api/friends', { method: 'POST', body: { email: b.dataset.add } }), b)) {
          toast("Added! You can now see each other's recipes.");
        }
      };
    });
    app.querySelectorAll('[data-remove]').forEach((b) => {
      b.onclick = async () => {
        if (!(await confirmDialog({ title: `Remove ${b.dataset.name}?`, message: "You'll stop seeing each other's recipes. Copies you already saved stay in your recipe box.", confirm: 'Remove', danger: true }))) return;
        if (await update(() => api(`/api/friends?email=${encodeURIComponent(b.dataset.remove)}`, { method: 'DELETE' }), b)) toast('Removed');
      };
    });
    app.querySelectorAll('[data-cancel]').forEach((b) => {
      b.onclick = () => update(() => api(`/api/friends?email=${encodeURIComponent(b.dataset.cancel)}`, { method: 'DELETE' }), b);
    });
    app.querySelectorAll('[data-invite]').forEach((b) => {
      b.onclick = async () => {
        const url = siteBase();
        const text = 'I keep my recipes in Recipe Box. Make a free account and add me so we can see each other\'s recipes:';
        if (navigator.share) { try { await navigator.share({ title: 'Recipe Box', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
        try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Invite copied. Paste it into a text or email.'); }
        catch { toast(url); }
      };
    });
  };

  draw();
}

export async function renderFriendBox({ app, params, isCurrent }) {
  const friend = params[0];
  const data = await api(`/api/friends/${friend}/recipes`);
  if (!isCurrent()) return;
  const first = esc(data.name.split(' ')[0]);
  document.title = `${data.name}'s recipes · Recipe Box`;
  app.innerHTML = `
    <a class="back-link" href="#/family" data-link>${icon('back')} Family &amp; friends</a>
    <div class="page-head"><h1>${first}'s Recipes<span class="count">(${data.recipes.length})</span></h1></div>
    ${data.recipes.length ? `
      <div class="toolbar">
        <label class="search-box"><span class="sr-only">Search ${first}'s recipes</span>${icon('search')}
          <input type="search" id="q" placeholder="Search ${first}'s recipes…" autocomplete="off"></label>
        ${viewToggleHtml()}
      </div>
      <div id="grid"></div>
      <p class="muted" id="none" hidden>No recipes match that search.</p>`
    : `<div class="empty"><h2>No recipes yet</h2><p>${first} hasn't saved any recipes yet.</p></div>`}`;
  const grid = app.querySelector('#grid');
  if (!grid) return;
  const show = (q) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = data.recipes.filter((r) => {
      const hay = [r.title, r.description, (r.ingredients || []).join(' '), r.categories.join(' ')].join('\n').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    grid.innerHTML = list.length ? recipesHtml(list, { href: (r) => `#/family/${friend}/${r.id}` }) : '';
    app.querySelector('#none').hidden = list.length > 0;
  };
  app.querySelector('#q').addEventListener('input', (e) => show(e.target.value));
  bindViewToggle(app, () => show(app.querySelector('#q').value));
  show('');
}

export async function renderFriendRecipe({ app, params, isCurrent }) {
  const [friend, id] = params;
  const { recipe: r } = await api(`/api/friends/${friend}/recipes/${id}`);
  if (!isCurrent()) return;
  document.title = `${r.title} · Recipe Box`;
  const first = esc(r.shared_by.split(' ')[0]);
  const banner = `<a class="back-link" href="#/family/${friend}" data-link>${icon('back')} ${first}'s recipes</a>
    <div class="notice info shared-banner">${icon('user')}<div style="flex:1">From <strong>${esc(r.shared_by)}</strong>'s recipe box.${r.categories.length ? ` <span class="muted">${esc(r.categories.join(' · '))}</span>` : ''}</div></div>`;
  const action = `<button class="btn primary" id="save">${icon('plus')} Save a copy to my recipes</button>`;
  app.className = '';
  app.innerHTML = readonlyRecipeHtml(r, { banner, action });
  const save = app.querySelector('#save');
  save.onclick = async () => {
    save.classList.add('loading');
    save.disabled = true;
    try {
      const { recipe } = await api(`/api/friends/${friend}/recipes/${id}/save`, { method: 'POST' });
      toast('Saved to your recipe box');
      navigate(`/recipe/${recipe.id}`);
    } catch (e) {
      toast(e.message, { error: true });
      save.classList.remove('loading');
      save.disabled = false;
    }
  };
}
