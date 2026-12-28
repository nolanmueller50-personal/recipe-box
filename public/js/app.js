import { api, toast, esc } from './ui.js';
import { sb } from './backend.js';
import { icon } from './icons.js';
import { state } from './state.js';
import { renderLogin, renderSignup, renderForgot, renderResetPassword } from './views/auth.js';
import { renderLibrary } from './views/library.js';
import { renderAdd, renderAddLink, renderAddPhoto, renderAddText, renderAddPage, renderShare } from './views/add.js';
import { renderEditor } from './views/editor.js';
import { renderRecipe } from './views/recipe.js';
import { renderShopping } from './views/shopping.js';
import { renderCategories } from './views/categories.js';
import { renderAccount } from './views/account.js';
import { renderShared } from './views/shared.js';
import { renderImportFiles } from './views/import-files.js';
import { renderCards } from './views/cards.js';
import { renderPlan } from './views/plan.js';
import './timers.js';
import { renderFamily, renderFriendBox, renderFriendRecipe } from './views/family.js';

const app = document.getElementById('app');

const routes = [
  { path: /^\/login$/, view: renderLogin, public: true },
  { path: /^\/signup$/, view: renderSignup, public: true },
  { path: /^\/forgot$/, view: renderForgot, public: true },
  { path: /^\/reset-password$/, view: renderResetPassword },
  { path: /^\/$/, view: renderLibrary, nav: 'recipes' },
  { path: /^\/add$/, view: renderAdd, nav: 'add' },
  { path: /^\/add\/link$/, view: renderAddLink, nav: 'add' },
  { path: /^\/add\/photo$/, view: renderAddPhoto, nav: 'add' },
  { path: /^\/add\/text$/, view: renderAddText, nav: 'add' },
  { path: /^\/add\/manual$/, view: (ctx) => renderEditor({ ...ctx, fresh: true }), nav: 'add' },
  { path: /^\/new$/, view: renderEditor, nav: 'add' },
  { path: /^\/share$/, view: renderShare, nav: 'add' },
  { path: /^\/add\/page$/, view: renderAddPage, nav: 'add' },
  { path: /^\/add\/cards$/, view: renderCards, nav: 'add' },
  { path: /^\/add\/files$/, view: renderImportFiles, nav: 'add' },
  { path: /^\/recipe\/(\d+)$/, view: renderRecipe, nav: 'recipes' },
  { path: /^\/recipe\/(\d+)\/edit$/, view: renderEditor, nav: 'recipes' },
  { path: /^\/recipe\/(\d+)\/cook$/, view: (ctx) => renderRecipe({ ...ctx, cook: true }), nav: 'recipes' },
  { path: /^\/plan$/, view: renderPlan, nav: 'plan' },
  { path: /^\/shopping$/, view: renderShopping, nav: 'shopping' },
  { path: /^\/categories$/, view: renderCategories, nav: 'recipes' },
  { path: /^\/account$/, view: renderAccount, nav: 'account' },
  { path: /^\/family$/, view: renderFamily, nav: 'recipes' },
  { path: /^\/family\/([0-9a-f-]{36})$/, view: renderFriendBox, nav: 'recipes' },
  { path: /^\/family\/([0-9a-f-]{36})\/(\d+)$/, view: renderFriendRecipe, nav: 'recipes' },
  // A recipe someone shared: open to everyone with the link.
  { path: /^\/s\/([\w-]+)$/, view: renderShared, nav: 'recipes', anyone: true },
];

const NAV = [
  { key: 'recipes', href: '#/', label: 'Recipes', icon: 'book' },
  { key: 'plan', href: '#/plan', label: 'Meal plan', short: 'Plan', icon: 'calendar' },
  { key: 'add', href: '#/add', label: 'Add recipe', short: 'Add', icon: 'plus' },
  { key: 'shopping', href: '#/shopping', label: 'Shopping list', short: 'Shopping', icon: 'cart' },
  { key: 'account', href: '#/account', label: 'Account', icon: 'user' },
];

function renderNav(active) {
  const top = document.getElementById('top-nav');
  const tab = document.getElementById('tabbar');
  const show = Boolean(state.user);
  top.hidden = !show;
  tab.hidden = !show;
  if (!show) return;
  top.innerHTML = NAV.map((n) => `<a href="${n.href}" data-link class="${n.key === active ? 'active' : ''} ${n.key === 'add' ? 'add-link' : ''}">${icon(n.icon)}<span class="${n.short ? 'long' : ''}">${n.label}</span>${n.short ? `<span class="short">${n.short}</span>` : ''}</a>`).join('');
  tab.innerHTML = NAV.map((n) => n.key === 'add'
    ? `<a href="${n.href}" data-link class="add-tab ${n.key === active ? 'active' : ''}"><span class="bubble">${icon(n.icon)}</span><span>${n.short}</span></a>`
    : `<a href="${n.href}" data-link class="${n.key === active ? 'active' : ''}">${icon(n.icon)}<span>${n.short || n.label}</span></a>`).join('');
}

let renderToken = 0;

// Pages live after the "#" (e.g. .../recipe-box/#/recipe/5) so the site works
// on simple static hosting like GitHub Pages.
const routeOf = () => {
  const h = location.hash.startsWith('#/') ? location.hash.slice(1) : '/';
  return new URL(h, 'https://app.local');
};
const setRoute = (url, replace) => {
  const full = location.pathname + '#' + url;
  if (replace) history.replaceState({}, '', full);
  else history.pushState({}, '', full);
};

export async function navigate(url, { replace = false, force = false } = {}) {
  if (url.startsWith('#')) url = url.slice(1);
  if (!force && state.leaveGuard && !(await state.leaveGuard())) return;
  state.leaveGuard = null;
  setRoute(url, replace);
  await render();
  window.scrollTo(0, 0);
}
window.navigate = navigate;

let currentUrl = '/';

async function render() {
  const token = ++renderToken;
  const url = routeOf();
  currentUrl = url.pathname + url.search;
  const route = routes.find((r) => r.path.test(url.pathname));
  if (!route) {
    setRoute('/', true);
    return render();
  }
  if (state.recovery && url.pathname !== '/reset-password') {
    setRoute('/reset-password', true);
    return render();
  }
  if (!route.public && !route.anyone && !state.user) {
    const next = url.pathname + url.search;
    setRoute(next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`, true);
    return render();
  }
  if (route.public && state.user) {
    setRoute('/', true);
    return render();
  }
  const m = url.pathname.match(route.path);
  renderNav(route.nav);
  document.body.classList.toggle('logged-out', !state.user);
  app.className = '';
  document.title = 'Recipe Box';
  try {
    await route.view({ app, params: m.slice(1), query: url.searchParams, isCurrent: () => token === renderToken });
  } catch (e) {
    if (token !== renderToken) return;
    if (e.status === 401) return;
    if (!e.status) console.error(e);
    app.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${e.status === 404 ? 'We couldn\u2019t find that page. It may have been deleted.' : esc(e.message || 'Please try again.')}</p><a class="btn primary" href="#/" data-link>Back to my recipes</a></div>`;
  }
}

// Intercept clicks on internal links.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});

window.addEventListener('popstate', async () => {
  if (state.leaveGuard) {
    const target = routeOf();
    // Put the page back while we ask, so the address bar matches what's shown.
    setRoute(currentUrl, false);
    if (!(await state.leaveGuard())) return;
    state.leaveGuard = null;
    setRoute(target.pathname + target.search, true);
  }
  render();
});

window.addEventListener('beforeunload', (e) => {
  if (state.leaveGuard) { e.preventDefault(); e.returnValue = ''; }
});

window.addEventListener('auth-expired', () => {
  if (!state.user) return;
  state.user = null;
  state.leaveGuard = null;
  toast('You were signed out. Please log in again.', { error: true });
  navigate('/login', { force: true });
});

export function setUser(user) {
  state.user = user;
  state.categories = null;
}

// Arriving from a password reset email.
const startHash = location.hash;
if (/type=recovery/.test(startHash)) state.recovery = true;
sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') state.recovery = true;
});

async function start() {
  // The phone's Share menu opens ".../?url=...": hand it to the share page.
  const qs = new URLSearchParams(location.search);
  if (qs.has('url') || qs.has('text')) {
    history.replaceState({}, '', location.pathname + '#/share?' + qs.toString());
  }
  try {
    const [{ user }, config] = await Promise.all([api('/api/me'), api('/api/config')]);
    state.user = user;
    state.config = config;
  } catch (e) {
    app.innerHTML = `<div class="empty"><h2>Can't connect</h2><p>${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div>`;
    return;
  }
  // Clean leftovers of the email link out of the address bar.
  if (/access_token=|error=|type=recovery/.test(location.hash)) history.replaceState({}, '', location.pathname + '#/');
  const linkError = new URLSearchParams(startHash.replace(/^#/, '')).get('error_description');
  if (linkError && !state.recovery) {
    toast(/expired|invalid/i.test(linkError) ? 'That reset link has expired or was already used. Please ask for a new one.' : linkError, { error: true });
    setRoute('/forgot', true);
  }
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
