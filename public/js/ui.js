import { icon } from './icons.js';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- API ----------
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = { 'X-Requested-With': 'fetch' };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError("Can't reach the server. Check your internet connection and try again.", 0);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth')) window.dispatchEvent(new CustomEvent('auth-expired'));
    throw new ApiError(data?.error || `Something went wrong (${res.status}).`, res.status);
  }
  return data;
}

// ---------- toasts ----------
export function toast(message, { error = false, action, onAction, timeout = 3500 } = {}) {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.setAttribute('role', error ? 'alert' : 'status');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.remove(); onAction?.(); };
  box.appendChild(el);
  // Keep at most two messages on screen.
  while (box.children.length > 2) box.firstElementChild.remove();
  setTimeout(() => el.remove(), error ? Math.max(timeout, 6000) : timeout);
}

// ---------- modal ----------
export function modal(contentHtml, { wide = false, onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${contentHtml}</div>`;
  const prevFocus = document.activeElement;
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey);
    prevFocus?.focus?.();
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(back);
  const first = back.querySelector('input, textarea, select, button.primary, button');
  first?.focus();
  return { el: back.querySelector('.modal'), close };
}

export function confirmDialog({ title, message, confirm = 'OK', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`
      <h2>${esc(title)}</h2>
      ${message ? `<p>${esc(message)}</p>` : ''}
      <div class="actions">
        <button class="btn" data-no>${esc(cancel)}</button>
        <button class="btn ${danger ? 'danger-solid' : 'primary'}" data-yes>${esc(confirm)}</button>
      </div>`, { onClose: () => { if (!done) resolve(false); } });
    m.el.querySelector('[data-no]').onclick = () => { done = true; m.close(); resolve(false); };
    m.el.querySelector('[data-yes]').onclick = () => { done = true; m.close(); resolve(true); };
    m.el.querySelector('[data-yes]').focus();
  });
}

export function promptDialog({ title, label, value = '', confirm = 'Save', placeholder = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`
      <form>
        <h2>${esc(title)}</h2>
        <div class="field"><label for="prompt-input">${esc(label)}</label>
          <input id="prompt-input" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="50" autocomplete="off"></div>
        <div class="actions">
          <button class="btn" type="button" data-no>Cancel</button>
          <button class="btn primary" type="submit">${esc(confirm)}</button>
        </div>
      </form>`, { onClose: () => { if (!done) resolve(null); } });
    const input = m.el.querySelector('input');
    input.focus();
    input.select();
    m.el.querySelector('[data-no]').onclick = () => { done = true; m.close(); resolve(null); };
    m.el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      done = true;
      m.close();
      resolve(v);
    };
  });
}

export function lightbox(src) {
  const m = modal(`<div class="lightbox"><img src="${esc(src)}" alt="Recipe photo"></div>
    <div class="actions"><a class="btn" href="${esc(src)}" target="_blank" rel="noopener">Open full size</a><button class="btn primary" data-close>Close</button></div>`, { wide: true });
  m.el.querySelector('[data-close]').onclick = m.close;
}

// ---------- stars ----------
export function starsDisplay(n, size = 16) {
  let s = '';
  for (let i = 1; i <= 5; i++) s += `<span class="${i <= n ? '' : 'off'}">${icon('star', `style="width:${size}px;height:${size}px"`)}</span>`;
  return `<span class="stars" aria-label="${n} out of 5 stars">${s}</span>`;
}

/** Interactive 1-5 star picker. Clicking the current value clears it. */
export function starInput(container, value, onChange) {
  const render = () => {
    container.innerHTML = `<span class="star-input" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((i) =>
      `<button type="button" class="${i <= value ? 'on' : ''}" data-v="${i}" role="radio" aria-checked="${i === value}" aria-label="${i} star${i > 1 ? 's' : ''}">${icon('star')}</button>`).join('')}</span>`;
    container.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        const v = Number(b.dataset.v);
        value = v === value ? 0 : v;
        render();
        onChange(value);
      };
    });
  };
  render();
  return { get value() { return value; } };
}

// ---------- recipe visuals ----------
const PALETTE = [['#c2603a', '#e39a5f'], ['#5f7f4f', '#9dbb7d'], ['#8a5a44', '#c49274'], ['#a8443f', '#e07b6a'], ['#4f6f7f', '#8fb3c2'], ['#9b6b1f', '#d9a64a'], ['#6c5a8a', '#a796c4']];
export function placeholderStyle(title) {
  let h = 0;
  for (const c of String(title)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = PALETTE[h % PALETTE.length];
  return `background: linear-gradient(135deg, ${a}, ${b})`;
}

export function recipeImage(r, cls = '') {
  if (r.image) return `<img class="${cls}" src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'placeholder',style:this.dataset.ph,textContent:this.dataset.initial}))" data-ph="${esc(placeholderStyle(r.title))}" data-initial="${esc((r.title || '?').trim()[0]?.toUpperCase() || '?')}">`;
  return `<div class="placeholder" style="${placeholderStyle(r.title)}">${esc((r.title || '?').trim()[0]?.toUpperCase() || '?')}</div>`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- images ----------
/**
 * Shrink a photo before uploading (phones take huge pictures).
 * Returns a JPEG Blob, or the original file if the browser can't decode it.
 */
export async function shrinkImage(file, maxDim = 2000, quality = 0.86) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5 * 1024 * 1024 && /jpe?g|png|webp/.test(file.type)) {
      bmp.close?.();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
    return blob || file;
  } catch {
    return file;
  }
}

export async function uploadImage(file) {
  const blob = await shrinkImage(file, 1600, 0.85);
  const form = new FormData();
  form.append('image', blob, 'photo.jpg');
  const { path } = await api('/api/uploads', { method: 'POST', form });
  return path;
}

export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.classList.add('loading');
    if (label) btn.textContent = label;
  } else {
    btn.classList.remove('loading');
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}
