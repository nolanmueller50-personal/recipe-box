import { api } from './ui.js';

function savedSort() {
  try { return localStorage.getItem('rb-sort') || 'newest'; } catch { return 'newest'; }
}

export const state = {
  user: null,
  config: { aiEnabled: false, allowSignups: true },
  categories: null,
  // Recipe draft handed from an import page to the editor.
  draft: null,
  // Library filters survive navigating to a recipe and back.
  // The sort order is also remembered on this device.
  library: { q: '', category: '', favorite: false, sort: savedSort() },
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
