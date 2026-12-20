import { api, esc, toast, modal, todayIso } from '../ui.js';
import { exportBackup } from '../backend.js';
import { icon } from '../icons.js';
import { state, invalidateCategories } from '../state.js';
import { navigate, setUser } from '../app.js';

export function renderAccount({ app, query }) {
  document.title = 'Account · Recipe Box';
  app.className = 'narrow';
  const u = state.user;
  app.innerHTML = `
    <div class="page-head"><h1>Account</h1></div>

    <form class="card" id="profile">
      <h2>Your details</h2>
      <div class="field"><label for="name">Name</label><input id="name" type="text" value="${esc(u.name)}" maxlength="80"></div>
      <div class="field"><span class="label">Email</span><span>${esc(u.email)}</span></div>
      <button class="btn primary" type="submit">Save</button>
    </form>

    <form class="card" id="pw">
      <h2>Change password</h2>
      <div class="error-box" hidden></div>
      <div class="field"><label for="cur">Current password</label><input id="cur" type="password" autocomplete="current-password"></div>
      <div class="field"><label for="new">New password</label><input id="new" type="password" autocomplete="new-password" minlength="8"><p class="hint">At least 8 characters.</p></div>
      <button class="btn primary" type="submit">Change password</button>
    </form>

    <div class="card" id="backup">
      <h2>Backup</h2>
      <p class="muted">Download a copy of all your recipes, photos, notes and ratings.</p>
      <ul class="muted backup-kinds">
        <li><strong>Excel spreadsheet</strong>: easy to read and print with Excel, Google Sheets or Numbers. A list of all recipes with links to a tab for each one, with its photos. Works even without this website.</li>
        <li><strong>Backup file</strong>: an exact copy you can restore into Recipe Box later.</li>
      </ul>
      <div class="row">
        <button class="btn primary" id="excel" type="button">${icon('download')} Download as Excel</button>
        <button class="btn" id="export" type="button">${icon('download')} Download backup file</button>
        <label class="btn" style="position:relative">${icon('upload')} Restore from backup
          <input type="file" accept=".json,application/json" id="restore" style="position:absolute;inset:0;opacity:0;cursor:pointer"></label>
      </div>
      <p class="hint mt">Restoring adds the recipes from the backup. Recipes you already have are skipped, so nothing gets duplicated or overwritten.</p>
    </div>

    <div class="card">
      <h2>Use it like an app</h2>
      <p><strong>iPhone / iPad:</strong> open this site in Safari, tap the Share button ${icon('share', 'style="width:18px;height:18px;vertical-align:-3px"')}, then <em>Add to Home Screen</em>.</p>
      <p style="margin:0"><strong>Android:</strong> open this site in Chrome, tap ⋮, then <em>Add to Home screen</em> or <em>Install app</em>. Then you can share recipes straight to Recipe Box from other apps.</p>
    </div>

    <div class="card">
      <div class="row">
        <button class="btn" id="logout">${icon('logout')} Log out</button>
        <span class="spacer" style="flex:1"></span>
        <button class="btn danger" id="delete">${icon('trash')} Delete account</button>
      </div>
    </div>`;

  app.querySelector('#profile').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const { user } = await api('/api/me', { method: 'PUT', body: { name: app.querySelector('#name').value } });
      state.user = user;
      toast('Saved');
    } catch (ex) { toast(ex.message, { error: true }); }
  };

  const pw = app.querySelector('#pw');
  pw.onsubmit = async (e) => {
    e.preventDefault();
    const err = pw.querySelector('.error-box');
    err.hidden = true;
    try {
      await api('/api/me/password', { method: 'PUT', body: { current: pw.querySelector('#cur').value, password: pw.querySelector('#new').value } });
      pw.reset();
      toast('Password changed');
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  };

  app.querySelector('#restore').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      toast("That file isn't a Recipe Box backup.", { error: true });
      return;
    }
    const label = app.querySelector('#restore').closest('label');
    label.classList.add('loading');
    try {
      const { imported } = await api('/api/import/backup', { method: 'POST', body: data });
      invalidateCategories();
      toast(imported ? `Restored ${imported} recipe${imported === 1 ? '' : 's'}` : 'No new recipes in that backup', { action: imported ? 'View' : undefined, onAction: () => navigate('/') });
    } catch (ex) {
      toast(ex.message, { error: true });
    } finally {
      label.classList.remove('loading');
    }
  };

  app.querySelector('#logout').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    navigate('/login', { replace: true });
  };

  app.querySelector('#delete').onclick = () => {
    const m = modal(`
      <form>
        <h2>Delete your account?</h2>
        <p>This permanently deletes your account and <strong>all of your recipes, photos and notes</strong>. Consider downloading a backup first.</p>
        <div class="error-box" hidden></div>
        <div class="field"><label for="del-pw">Type your password to confirm</label><input id="del-pw" type="password" autocomplete="current-password"></div>
        <div class="actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn danger-solid" type="submit">Delete everything</button></div>
      </form>`);
    m.el.querySelector('[data-close]').onclick = m.close;
    m.el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/me', { method: 'DELETE', body: { password: m.el.querySelector('#del-pw').value } });
        m.close();
        setUser(null);
        navigate('/signup', { replace: true });
      } catch (ex) {
        const err = m.el.querySelector('.error-box');
        err.textContent = ex.message;
        err.hidden = false;
      }
    };
  };
  app.querySelector('#export').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.classList.add('loading');
    try {
      const data = await exportBackup();
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `recipe-box-backup-${todayIso()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (ex) {
      toast(ex.message || 'Could not make the backup. Please try again.', { error: true });
    } finally {
      btn.classList.remove('loading');
    }
  };
  app.querySelector('#excel').onclick = async (e) => {
    const btn = e.currentTarget;
    const label = btn.innerHTML;
    btn.classList.add('loading');
    btn.disabled = true;
    try {
      const { exportRecipesToExcel } = await import('../excel-export.js');
      const blob = await exportRecipesToExcel({
        ownerName: state.user?.name || '',
        onProgress: (text) => { btn.textContent = text; },
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `recipes-${todayIso()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast('Spreadsheet downloaded');
    } catch (ex) {
      toast(ex.message || 'Could not make the spreadsheet. Please try again.', { error: true });
    } finally {
      btn.innerHTML = label;
      btn.classList.remove('loading');
      btn.disabled = false;
    }
  };
  if (query.get('section') === 'backup') setTimeout(() => app.querySelector('#backup').scrollIntoView({ behavior: 'smooth' }), 50);
}
