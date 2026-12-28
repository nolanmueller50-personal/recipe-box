import { api, esc, toast, shrinkImage } from '../ui.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import { navigate } from '../app.js';
import { cropPhoto } from '../crop.js';
import { siteBase } from '../backend.js';

// Photos picked on the hub page are handed to the photo page through here.
let pendingFiles = [];

export function renderAdd({ app }) {
  document.title = 'Add a recipe · Recipe Box';
  // Opens Recipe Box in a new tab and hands it the page the user is looking at.
  const o = location.origin;
  const pageUrl = siteBase() + '#/add/page';
  const bookmarklet = `javascript:(()=>{const m={type:'recipe-box-page',url:location.href,html:document.documentElement.outerHTML};const w=window.open('${pageUrl}','_blank');if(!w){alert('Please allow pop-ups for this site to save recipes.');return}let n=0;const t=setInterval(()=>{w.postMessage(m,'${o}');if(++n>60)clearInterval(t)},250);addEventListener('message',e=>{if(e.origin==='${o}'&&e.data==='recipe-box-got-it')clearInterval(t)})})()`;
  app.className = '';
  app.innerHTML = `
    <div class="page-head"><h1>Add a recipe</h1></div>
    <p class="muted" style="margin-top:-8px">Pick how you found it. You'll get a chance to check and edit everything before it's saved.</p>
    <div class="add-options">
      <a class="add-option" href="#/add/link" data-link>
        <span class="oicon">${icon('link')}</span>
        <div><strong>Paste a link</strong><span>From any recipe website. We skip the ads and stories.</span></div>
      </a>
      <label class="add-option">
        <span class="oicon">${icon('camera')}</span>
        <div><strong>Take a photo</strong><span>Of a cookbook page, magazine or recipe card.</span></div>
        <input type="file" accept="image/*" capture="environment" data-pick aria-label="Take a photo">
      </label>
      <label class="add-option">
        <span class="oicon">${icon('image')}</span>
        <div><strong>Choose photos</strong><span>From your photo library or screenshots. Pick several for multi-page recipes.</span></div>
        <input type="file" accept="image/*" multiple data-pick aria-label="Choose photos">
      </label>
      <a class="add-option" href="#/add/cards" data-link>
        <span class="oicon">${icon('list')}</span>
        <div><strong>Add a stack of cards</strong><span>Lots of handwritten or printed recipe cards at once. Each photo becomes a recipe.</span></div>
      </a>
      <a class="add-option" href="#/add/text" data-link>
        <span class="oicon">${icon('clipboard')}</span>
        <div><strong>Paste text</strong><span>From an email, text message, Facebook post or document.</span></div>
      </a>
      <a class="add-option" href="#/add/files" data-link>
        <span class="oicon">${icon('file')}</span>
        <div><strong>Import files</strong><span>PDFs, Google Docs, Word documents or text files. One, or a whole folder at once.</span></div>
      </a>
      <a class="add-option" href="#/add/manual" data-link>
        <span class="oicon">${icon('pencil')}</span>
        <div><strong>Type it in</strong><span>Start with a blank recipe card.</span></div>
      </a>
      <a class="add-option" href="#/account?section=backup" data-link>
        <span class="oicon">${icon('upload')}</span>
        <div><strong>Restore a backup</strong><span>Bring in recipes from a Recipe Box backup file.</span></div>
      </a>
    </div>

    <div class="more-ways">
      <h2>Even faster ways</h2>
      <details>
        <summary>${icon('phone', 'style="width:20px;height:20px;vertical-align:-4px"')} Save from your phone's Share button</summary>
        <p>Add Recipe Box to your home screen, then when you're looking at a recipe in Safari, Chrome, Facebook or Pinterest, tap <strong>Share</strong> and choose Recipe Box.</p>
        <p><strong>iPhone:</strong> open this site in Safari, tap the Share button, then <em>Add to Home Screen</em>. iPhones don't let websites appear in the Share menu, so on iPhone tap <em>Copy</em> on the recipe page instead and use <a href="#/add/link" data-link>Paste a link</a>.</p>
        <p><strong>Android:</strong> open this site in Chrome, tap the ⋮ menu, then <em>Add to Home screen</em> (or <em>Install app</em>). Recipe Box will then show up when you tap Share on any recipe.</p>
      </details>
      <details>
        <summary>${icon('bookmark', 'style="width:20px;height:20px;vertical-align:-4px"')} One-click button for your computer's browser</summary>
        <p>Drag this button up to your browser's bookmarks bar. When you're on a recipe page, click it to save the recipe here. It works even on sites that block the "Paste a link" option, because it reads the page you already have open.</p>
        <p><a class="bookmarklet" href="${esc(bookmarklet)}" onclick="event.preventDefault();alert('Drag this button to your bookmarks bar instead of clicking it.')">+ Save to Recipe Box</a></p>
      </details>
    </div>
  `;
  app.querySelectorAll('input[data-pick]').forEach((input) => {
    input.onchange = () => {
      if (!input.files.length) return;
      pendingFiles = [...input.files];
      navigate('/add/photo');
    };
  });
}

// ---------------- link ----------------
export function renderAddLink({ app, query, isCurrent }) {
  document.title = 'Paste a link · Recipe Box';
  app.className = 'narrow';
  const initial = query.get('url') || '';
  app.innerHTML = `
    <a class="back-link" href="#/add" data-link>${icon('back')} Add a recipe</a>
    <div class="card" id="box">
      <h1>Paste a recipe link</h1>
      <p class="muted">Copy the web address of any recipe page and paste it below. We'll pull out just the ingredients and instructions.</p>
      <form id="f" novalidate>
        <div class="error-box" hidden></div>
        <div class="field">
          <label for="url">Recipe link</label>
          <input id="url" type="text" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://www.example.com/best-chili-recipe" value="${esc(initial)}" autocomplete="off" required>
        </div>
        <div class="row">
          <button class="btn primary" type="submit">${icon('download')} Get recipe</button>
          ${navigator.clipboard?.readText ? `<button class="btn" type="button" id="paste">${icon('clipboard')} Paste from clipboard</button>` : ''}
        </div>
      </form>
    </div>`;
  const form = app.querySelector('#f');
  const err = form.querySelector('.error-box');
  const input = form.querySelector('#url');
  form.querySelector('#paste')?.addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) input.value = t.trim();
      input.focus();
    } catch {
      toast('Your browser blocked reading the clipboard. Tap the box and paste instead.');
      input.focus();
    }
  });

  const run = async () => {
    const url = input.value.trim();
    if (!url) { input.focus(); return; }
    err.hidden = true;
    const box = app.querySelector('#box');
    const saved = box.innerHTML;
    box.innerHTML = `<div class="working"><div class="spinner"></div><h2>Getting the recipe…</h2><p>Visiting the page and skipping the ads.</p></div>`;
    try {
      const { draft } = await api('/api/import/url', { method: 'POST', body: { url } });
      if (!isCurrent()) return;
      state.draft = draft;
      navigate('/new', { replace: true });
    } catch (e) {
      if (!isCurrent()) return;
      box.innerHTML = saved;
      renderAddLinkErrors(app, e.message, url);
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); run(); };
  if (initial && query.get('auto') === '1') run();
  else input.focus();
}

function renderAddLinkErrors(app, message, url) {
  const form = app.querySelector('#f');
  form.querySelector('#url').value = url;
  const err = form.querySelector('.error-box');
  err.innerHTML = `${esc(message)}<div class="row mt"><a class="btn small" href="#/add/text?from=${encodeURIComponent((url.match(/https?:\/\/\S+/i) || [''])[0])}" data-link>${icon('clipboard')} Paste text instead</a></div>
    <p class="small mt">Quick way: on the recipe page choose <strong>Select all</strong>, then <strong>Copy</strong>, and paste it all. We find the recipe and leave out the rest.</p>`;
  err.hidden = false;
  form.onsubmit = (e) => { e.preventDefault(); navigate('/add/link?auto=1&url=' + encodeURIComponent(form.querySelector('#url').value), { replace: true }); };
  form.querySelector('#paste')?.addEventListener('click', async () => {
    try { form.querySelector('#url').value = (await navigator.clipboard.readText()).trim(); } catch { /* ignore */ }
  });
}

// ---------------- photo ----------------
export function renderAddPhoto({ app, isCurrent }) {
  document.title = 'Scan a recipe · Recipe Box';
  app.className = 'narrow';
  let files = pendingFiles;
  pendingFiles = [];
  const urls = new Map();
  const urlFor = (f) => {
    if (!urls.has(f)) urls.set(f, URL.createObjectURL(f));
    return urls.get(f);
  };

  app.innerHTML = `
    <a class="back-link" href="#/add" data-link>${icon('back')} Add a recipe</a>
    <div class="card" id="box"></div>`;
  const box = app.querySelector('#box');

  const draw = (error = '') => {
    box.innerHTML = `
      <h1>Scan a recipe</h1>
      <p class="muted">Take a clear, well-lit photo straight above the page, as close as you can. If the recipe continues on another page, add more photos in order. If there are other recipes on the page, tap Crop to pick just one.</p>
      ${state.config.aiEnabled ? '' : `<div class="notice info">${icon('info')}<div>Printed and typed recipes read best. Handwritten cards are hard for the scanner, but you can still save the photo and type the recipe in.</div></div>`}
      ${error ? `<div class="error-box">${esc(error)}</div>` : ''}
      <div class="photo-strip">
        ${files.map((f, i) => `<div class="ph"><img src="${urlFor(f)}" alt="Page ${i + 1}"><span class="num">Page ${i + 1}</span><button type="button" data-rm="${i}" aria-label="Remove page ${i + 1}">${icon('x')}</button><button type="button" class="crop-btn" data-crop-page="${i}">Crop</button></div>`).join('')}
        <label class="add-more">${icon('camera', 'style="width:28px;height:28px"')}<span>${files.length ? 'Take another' : 'Take photo'}</span><input type="file" accept="image/*" capture="environment" data-add></label>
        <label class="add-more">${icon('image', 'style="width:28px;height:28px"')}<span>${files.length ? 'Add from library' : 'Choose photos'}</span><input type="file" accept="image/*" multiple data-add></label>
      </div>
      <div class="row">
        <button class="btn primary" id="read" ${files.length ? '' : 'disabled'}>${icon('check')} Read the recipe</button>
        <button class="btn" id="keep" ${files.length ? '' : 'disabled'} title="For handwritten cards">${icon('image')} Save photo &amp; type it myself</button>
      </div>`;
    box.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => { files.splice(Number(b.dataset.rm), 1); draw(); };
    });
    box.querySelectorAll('[data-crop-page]').forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.cropPage);
        const cropped = await cropPhoto(files[i], { title: 'Crop to one recipe', hint: 'Drag the corners around the recipe you want.' });
        if (cropped && isCurrent()) { files[i] = cropped; draw(); }
      };
    });
    box.querySelectorAll('input[data-add]').forEach((input) => {
      input.onchange = () => {
        const added = [...input.files];
        if (files.length + added.length > 8) toast('You can scan up to 8 pages at a time.', { error: true });
        files = files.concat(added).slice(0, 8);
        draw();
      };
    });
    box.querySelector('#read').onclick = () => process(true);
    box.querySelector('#keep').onclick = () => process(false);
  };

  // A cookbook page often has more than one recipe on it.
  const choose = (drafts, onPick) => {
    box.innerHTML = `
      <h1>Which recipe do you want?</h1>
      <p class="muted">We found ${drafts.length} recipes in your photo. Pick one to check and save. If they got mixed together, go back and crop the photo to just one.</p>
      <div class="recipe-choices">${drafts.map((d, i) => `<button type="button" data-pick-recipe="${i}">
        <strong>${esc(d.title || 'Recipe without a name')}</strong>
        <span>${esc((d.ingredients.length ? d.ingredients : d.instructions).slice(0, 4).join(', ').slice(0, 140) || 'No ingredients found')}</span></button>`).join('')}</div>`;
    box.querySelectorAll('[data-pick-recipe]').forEach((b) => { b.onclick = () => onPick(drafts[Number(b.dataset.pickRecipe)]); });
    window.scrollTo(0, 0);
  };

  const process = async (read) => {
    box.innerHTML = `<div class="working"><div class="spinner"></div><h2>${read ? 'Reading your recipe…' : 'Saving your photo…'}</h2>
      <p id="stage">Preparing photo${files.length > 1 ? 's' : ''}…</p>${read ? '<p class="hint">The first scan on a device takes longer while the reader downloads (about 40 MB, so Wi-Fi is best).</p>' : ''}</div>`;
    const stage = box.querySelector('#stage');
    try {
      const blobs = [];
      for (const f of files) blobs.push(await shrinkImage(f, 2200, 0.88));
      if (!isCurrent()) return;
      stage.textContent = read ? 'Uploading and getting the reader ready…' : 'Uploading…';
      if (read) {
        const form = new FormData();
        // Read at full detail (small fractions need it), save the smaller copy.
        for (const f of files) form.append('images', await shrinkImage(f, 3200, 0.92), 'page.jpg');
        blobs.forEach((b, i) => form.append('scans', b, `page-${i + 1}.jpg`));
        const res = await api('/api/import/photos', {
          method: 'POST',
          form,
          onProgress: (message) => { if (isCurrent()) stage.textContent = message; },
        });
        if (!isCurrent()) return;
        const pick = (draft) => { state.draft = { ...draft, ocr_text: res.ocr_text, warning: res.warning }; };
        if (res.drafts.length > 1) {
          urls.forEach((u) => URL.revokeObjectURL(u));
          choose(res.drafts, (draft) => { pick(draft); navigate('/new', { replace: true }); });
          return;
        }
        pick(res.drafts[0]);
      } else {
        const scans = [];
        for (const b of blobs) {
          const form = new FormData();
          form.append('image', b, 'photo.jpg');
          scans.push((await api('/api/uploads', { method: 'POST', form })).path);
        }
        if (!isCurrent()) return;
        state.draft = {
          title: '', ingredients: [], instructions: [], scans, source_type: 'photo',
          warning: 'Your photo is saved with this recipe. Type in the title and anything else you want to be able to search for.',
        };
      }
      urls.forEach((u) => URL.revokeObjectURL(u));
      navigate('/new', { replace: true });
    } catch (e) {
      if (!isCurrent()) return;
      draw(e.message);
    }
  };
  draw();
}

// ---------------- text ----------------
export function renderAddText({ app, query, isCurrent }) {
  document.title = 'Paste text · Recipe Box';
  app.className = 'narrow';
  app.innerHTML = `
    <a class="back-link" href="#/add" data-link>${icon('back')} Add a recipe</a>
    <form class="card" id="f">
      <h1>Paste recipe text</h1>
      <p class="muted">Copy the recipe from anywhere (an email, a text, a Facebook post, a Word document) and paste it here. We'll sort out the title, ingredients and steps. You can paste a whole web page too: choose <strong>Select all</strong>, then <strong>Copy</strong>.</p>
      <div class="error-box" hidden></div>
      <div class="field">
        <label for="text">Recipe text</label>
        <textarea id="text" rows="14" placeholder="Grandma's Banana Bread&#10;&#10;Ingredients&#10;3 ripe bananas&#10;1/3 cup melted butter&#10;…&#10;&#10;Instructions&#10;1. Preheat oven to 350°F…">${esc(query.get('text') || '')}</textarea>
      </div>
      <button class="btn primary" type="submit">${icon('check')} Organize recipe</button>
    </form>`;
  const form = app.querySelector('#f');
  const err = form.querySelector('.error-box');
  // A copied web page also carries its main heading, which is the recipe's name.
  let title = '';
  form.querySelector('#text').addEventListener('paste', (e) => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return;
    const heads = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('h1')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()).filter((t) => t.length > 2 && t.length <= 120);
    title = heads.length === 1 ? heads[0] : '';
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = form.querySelector('#text').value;
    if (!text.trim()) { form.querySelector('#text').focus(); return; }
    const btn = form.querySelector('button[type=submit]');
    btn.classList.add('loading');
    err.hidden = true;
    try {
      const { draft } = await api('/api/import/text', { method: 'POST', body: { text, title: text.includes(title) ? title : '', source_url: query.get('from') || '' } });
      if (!isCurrent()) return;
      state.draft = draft;
      navigate('/new', { replace: true });
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.classList.remove('loading');
    }
  };
  form.querySelector('#text').focus();
}

// ---------------- page sent by the bookmark button ----------------
export function renderAddPage({ app, isCurrent }) {
  document.title = 'Saving recipe · Recipe Box';
  app.className = 'narrow';
  app.innerHTML = `<div class="card" id="box"><div class="working"><div class="spinner"></div><h2>Getting the recipe…</h2><p>Reading the page you were on.</p></div></div>`;
  const box = app.querySelector('#box');
  let handled = false;
  const fail = (msg) => {
    box.innerHTML = `<h1>Couldn't save that page</h1><div class="error-box">${esc(msg)}</div>
      <div class="row"><a class="btn primary" href="#/add/text" data-link>${icon('clipboard')} Paste text instead</a><a class="btn" href="#/add" data-link>Other ways to add</a></div>`;
  };
  const onMessage = async (e) => {
    const d = e.data;
    if (handled || !d || d.type !== 'recipe-box-page' || typeof d.html !== 'string' || typeof d.url !== 'string') return;
    handled = true;
    window.removeEventListener('message', onMessage);
    try { e.source?.postMessage('recipe-box-got-it', e.origin); } catch { /* ignore */ }
    try {
      const { draft } = await api('/api/import/html', { method: 'POST', body: { url: d.url, html: d.html } });
      if (!isCurrent()) return;
      state.draft = draft;
      navigate('/new', { replace: true });
    } catch (ex) {
      if (isCurrent()) fail(ex.message);
    }
  };
  window.addEventListener('message', onMessage);
  setTimeout(() => {
    if (!handled && isCurrent()) {
      window.removeEventListener('message', onMessage);
      fail('No recipe page was received. Use the "Save to Recipe Box" bookmark button while you are on a recipe page.');
    }
  }, 20000);
}

// ---------------- share target ----------------
export function renderShare({ query }) {
  const all = [query.get('url'), query.get('text'), query.get('title')].filter(Boolean).join(' ');
  const m = all.match(/https?:\/\/[^\s<>"']+/i);
  if (m) return navigate('/add/link?auto=1&url=' + encodeURIComponent(m[0]), { replace: true });
  if (all.trim()) return navigate('/add/text?text=' + encodeURIComponent(all), { replace: true });
  return navigate('/add', { replace: true });
}
