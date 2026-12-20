import { api, esc } from '../ui.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import { navigate, setUser } from '../app.js';

function hero() {
  return `
  <div class="auth-hero">
    <h1>All your recipes, in one place.</h1>
    <p class="lead">Save recipes from any website without the ads and life stories, scan recipe cards with your phone, and keep notes on how they turned out.</p>
    <ul class="feature-list">
      <li><span class="ficon">${icon('link')}</span><div><strong>Paste a link</strong><span>Just the ingredients and steps. No pop-ups, no scrolling past stories.</span></div></li>
      <li><span class="ficon">${icon('camera')}</span><div><strong>Snap a photo</strong><span>Scan cookbook pages and recipe cards right from your phone.</span></div></li>
      <li><span class="ficon">${icon('pencil')}</span><div><strong>Make it yours</strong><span>Tweak recipes, rate them, and jot down notes for next time.</span></div></li>
      <li><span class="ficon">${icon('tag')}</span><div><strong>Stay organized</strong><span>Sort by category, search by ingredient, and build a shopping list.</span></div></li>
    </ul>
  </div>`;
}

function nextUrl(query) {
  const n = query.get('next');
  return n && n.startsWith('/') && !n.startsWith('//') ? n : '/';
}

export function renderLogin({ app, query }) {
  document.title = 'Log in · Recipe Box';
  app.innerHTML = `
  <div class="auth-wrap">
    ${hero()}
    <form class="card auth-card" novalidate>
      <h2>Welcome back</h2>
      <p class="muted">Log in to your recipe box.</p>
      <div class="error-box" hidden></div>
      <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required></div>
      <button class="btn primary block" type="submit">Log in</button>
      ${state.config.allowSignups ? `<p class="auth-switch">New here? <a href="/signup${query.get('next') ? `?next=${encodeURIComponent(query.get('next'))}` : ''}" data-link>Create an account</a></p>` : ''}
      <p class="auth-switch hint">Forgot your password? Ask whoever set up this site to reset it.</p>
    </form>
  </div>`;
  const form = app.querySelector('form');
  const err = form.querySelector('.error-box');
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.hidden = true;
    const btn = form.querySelector('button[type=submit]');
    btn.classList.add('loading');
    try {
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: { email: form.querySelector('#email').value, password: form.querySelector('#password').value },
      });
      setUser(user);
      navigate(nextUrl(query), { replace: true });
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.classList.remove('loading');
    }
  };
  form.querySelector('#email').focus();
}

export function renderSignup({ app, query }) {
  document.title = 'Create account · Recipe Box';
  if (!state.config.allowSignups) {
    app.innerHTML = `<div class="empty"><h2>Sign-ups are closed</h2><p>This recipe box isn't taking new accounts.</p><a class="btn primary" href="/login" data-link>Log in</a></div>`;
    return;
  }
  app.innerHTML = `
  <div class="auth-wrap">
    ${hero()}
    <form class="card auth-card" novalidate>
      <h2>Create your recipe box</h2>
      <p class="muted">It's free and takes a few seconds.</p>
      <div class="error-box" hidden></div>
      <div class="field"><label for="name">Your name</label><input id="name" type="text" autocomplete="given-name" required></div>
      <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="password">Password</label><input id="password" type="password" autocomplete="new-password" minlength="8" required>
        <p class="hint">At least 8 characters.</p></div>
      <button class="btn primary block" type="submit">Create account</button>
      <p class="auth-switch">Already have an account? <a href="/login" data-link>Log in</a></p>
    </form>
  </div>`;
  const form = app.querySelector('form');
  const err = form.querySelector('.error-box');
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.hidden = true;
    const btn = form.querySelector('button[type=submit]');
    btn.classList.add('loading');
    try {
      const { user } = await api('/api/auth/register', {
        method: 'POST',
        body: { name: form.querySelector('#name').value, email: form.querySelector('#email').value, password: form.querySelector('#password').value },
      });
      setUser(user);
      navigate(nextUrl(query), { replace: true });
    } catch (ex) {
      err.innerHTML = esc(ex.message);
      err.hidden = false;
      btn.classList.remove('loading');
    }
  };
  form.querySelector('#name').focus();
}
