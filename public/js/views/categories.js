import { api, esc, toast, confirmDialog, promptDialog } from '../ui.js';
import { icon } from '../icons.js';
import { state, loadCategories } from '../state.js';

export async function renderCategories({ app, isCurrent }) {
  document.title = 'Categories · Recipe Box';
  let categories = await loadCategories(true);
  if (!isCurrent()) return;
  app.className = 'narrow';

  const refresh = async () => {
    categories = await loadCategories(true);
    draw();
  };

  const draw = () => {
    app.innerHTML = `
      <a class="back-link" href="#/" data-link>${icon('back')} All recipes</a>
      <div class="card">
        <div class="page-head"><h1>Categories</h1><span class="spacer"></span><button class="btn primary small" id="add">${icon('plus')} New category</button></div>
        <p class="muted">Group your recipes however you like. A recipe can be in more than one category. To put a recipe in a category, open the recipe and tap <strong>Edit</strong>.</p>
        ${categories.length ? `<ul class="cat-list">${categories.map((c) => `
          <li>
            <span class="name"><a href="#/?category=${c.id}" data-link>${esc(c.name)}</a></span>
            <span class="n">${c.count} recipe${c.count === 1 ? '' : 's'}</span>
            <button class="btn small ghost" data-rename="${c.id}" aria-label="Rename ${esc(c.name)}">${icon('pencil')}</button>
            <button class="btn small ghost" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">${icon('trash')}</button>
          </li>`).join('')}</ul>` : '<p>No categories yet.</p>'}
      </div>`;
    app.querySelector('#add').onclick = async () => {
      const name = await promptDialog({ title: 'New category', label: 'Category name', placeholder: 'e.g. Holiday Favorites', confirm: 'Add category' });
      if (!name) return;
      try { await api('/api/categories', { method: 'POST', body: { name } }); await refresh(); } catch (e) { toast(e.message, { error: true }); }
    };
    app.querySelectorAll('[data-rename]').forEach((b) => {
      b.onclick = async () => {
        const c = categories.find((x) => x.id === Number(b.dataset.rename));
        const name = await promptDialog({ title: 'Rename category', label: 'Category name', value: c.name, confirm: 'Rename' });
        if (!name || name === c.name) return;
        try { await api(`/api/categories/${c.id}`, { method: 'PUT', body: { name } }); await refresh(); } catch (e) { toast(e.message, { error: true }); }
      };
    });
    app.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const c = categories.find((x) => x.id === Number(b.dataset.del));
        const ok = await confirmDialog({
          title: `Delete “${c.name}”?`,
          message: c.count ? `The ${c.count} recipe${c.count === 1 ? '' : 's'} in it will not be deleted; they just won't be in this category anymore.` : '',
          confirm: 'Delete category', danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/categories/${c.id}`, { method: 'DELETE' });
          if (state.library.category === String(c.id)) state.library.category = '';
          await refresh();
        } catch (e) { toast(e.message, { error: true }); }
      };
    });
  };
  draw();
}
