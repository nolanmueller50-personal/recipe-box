import { api } from './ui.js';

export const state = {
  user: null,
  config: { aiEnabled: false, allowSignups: true },
  categories: null,
  // Recipe draft handed from an import page to the editor.
  draft: null,
  // Library filters survive navigating to a recipe and back.
  library: { q: '', category: '', favorite: false, sort: 'newest' },
  // Called before leaving a page; return false to stay.
  leaveGuard: null,
};

export async function loadCategories(force = false) {
  if (!state.categories || force) {
    const { categories } = await api('/api/categories');
    state.categories = categories;
  }
  return state.categories;
}

export function invalidateCategories() {
  state.categories = null;
}
