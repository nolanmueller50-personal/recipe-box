// A simple crop box: drag the corners (or the whole box) over the part you want.
import { esc, modal } from './ui.js';

/**
 * Show a photo with a crop box. Resolves to a cropped JPEG, the original file
 * (whole photo), or null when cancelled.
 */
export async function cropPhoto(file, { title = 'Crop the photo', hint = 'Drag the corners around the part you want.', confirm = 'Use this part' } = {}) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return file; }
  const url = URL.createObjectURL(file);
  // The box, as fractions of the photo.
  const box = { l: 0.04, t: 0.04, r: 0.96, b: 0.96 };
  return new Promise((resolve) => {
    let result = null;
    const m = modal(`
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(hint)}</p>
      <div class="crop"><div class="crop-area"><img src="${url}" alt="" draggable="false">
        <div class="crop-box" tabindex="-1">${['tl', 'tr', 'bl', 'br'].map((c) => `<span class="crop-corner ${c}" data-c="${c}"></span>`).join('')}</div></div></div>
      <div class="actions">
        <button class="btn" type="button" data-cancel>Cancel</button>
        <button class="btn" type="button" data-whole>Use whole photo</button>
        <button class="btn primary" type="button" data-crop>${esc(confirm)}</button>
      </div>`, { wide: true, onClose: () => { URL.revokeObjectURL(url); bmp.close?.(); resolve(result); } });
    const area = m.el.querySelector('.crop-area');
    const el = m.el.querySelector('.crop-box');
    const draw = () => {
      el.style.left = `${box.l * 100}%`;
      el.style.top = `${box.t * 100}%`;
      el.style.width = `${(box.r - box.l) * 100}%`;
      el.style.height = `${(box.b - box.t) * 100}%`;
    };
    draw();
    el.onpointerdown = (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const corner = e.target.dataset.c || '';
      const from = { x: e.clientX, y: e.clientY, ...box };
      const size = area.getBoundingClientRect();
      const MIN = 0.06;
      const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
      el.onpointermove = (ev) => {
        const dx = (ev.clientX - from.x) / size.width;
        const dy = (ev.clientY - from.y) / size.height;
        if (!corner) {
          const mx = clamp(dx, -from.l, 1 - from.r);
          const my = clamp(dy, -from.t, 1 - from.b);
          Object.assign(box, { l: from.l + mx, r: from.r + mx, t: from.t + my, b: from.b + my });
        } else {
          if (corner[1] === 'l') box.l = clamp(from.l + dx, 0, box.r - MIN); else box.r = clamp(from.r + dx, box.l + MIN, 1);
          if (corner[0] === 't') box.t = clamp(from.t + dy, 0, box.b - MIN); else box.b = clamp(from.b + dy, box.t + MIN, 1);
        }
        draw();
      };
      el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; };
    };
    m.el.querySelector('[data-cancel]').onclick = m.close;
    m.el.querySelector('[data-whole]').onclick = () => { result = file; m.close(); };
    m.el.querySelector('[data-crop]').onclick = async (e) => {
      e.currentTarget.classList.add('loading');
      const w = Math.round((box.r - box.l) * bmp.width);
      const h = Math.round((box.b - box.t) * bmp.height);
      // Phones limit how big a canvas can be.
      const k = Math.min(1, 3600 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.round(w * k);
      c.height = Math.round(h * k);
      c.getContext('2d').drawImage(bmp, box.l * bmp.width, box.t * bmp.height, w, h, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
      result = blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
      m.close();
    };
  });
}
