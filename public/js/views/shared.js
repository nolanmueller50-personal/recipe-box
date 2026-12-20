// A recipe someone shared with a link (#/s/<token>). Works signed in or not.
import { api, esc, toast, starsDisplay, recipeImage } from '../ui.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import { navigate } from '../app.js';
import { isHeading, headingText, formatMinutes } from '../lib/recipe-utils.js';

function list(items, ordered) {
  let n = 0;
  return items.map((line) => {
    if (isHeading(line)) return `<li class="list-heading">${esc(headingText(line))}</li>`;
    n++;
    return ordered
      ? `<li class="step" style="counter-set: step ${n}">${esc(line)}</li>`
      : `<li><span>${esc(line)}</span></li>`;
  }).join('');
}

/** Read-only recipe page used for share links and friends' recipes. */
export function readonlyRecipeHtml(r, { banner, action }) {
  const facts = [
    r.servings && ['Servings', esc(r.servings)],
    r.prep_minutes && ['Prep', esc(formatMinutes(r.prep_minutes))],
    r.cook_minutes && ['Cook', esc(formatMinutes(r.cook_minutes))],
    r.total_minutes && ['Total', esc(formatMinutes(r.total_minutes))],
  ].filter(Boolean);

  return `
    ${banner}
    <div class="recipe-top">
      <div class="recipe-hero">${recipeImage(r)}</div>
      <div class="recipe-info">
        <h1>${esc(r.title)}</h1>
        ${r.description ? `<p class="desc">${esc(r.description)}</p>` : ''}
        ${r.rating ? `<p class="rating-row">${starsDisplay(r.rating, 20)} <span class="muted">${esc(r.shared_by)}'s rating</span></p>` : ''}
        ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div class="fact"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('')}</div>` : ''}
        <div class="action-row">${action}</div>
        ${r.source_url ? `<p class="source-line">From <a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source_name || new URL(r.source_url).hostname.replace(/^www\./, ''))}</a></p>` : ''}
      </div>
    </div>
    <div class="recipe-body">
      <section class="card">
        <div class="section-title"><h2>Ingredients</h2></div>
        ${r.ingredients.length ? `<ul class="ing-list plain">${list(r.ingredients, false)}</ul>` : '<p class="muted">No ingredients listed.</p>'}
      </section>
      <section>
        <div class="section-title"><h2>Instructions</h2></div>
        ${r.instructions.length ? `<ol class="step-list">${list(r.instructions, true)}</ol>` : '<p class="muted">No instructions listed.</p>'}
        ${r.notes ? `<div class="card mt"><h2>${esc(r.shared_by)}'s notes</h2><p class="pre-line">${esc(r.notes)}</p></div>` : ''}
      </section>
    </div>`;
}

export async function renderShared({ app, params, isCurrent }) {
  const token = params[0];
  const { recipe: r } = await api(`/api/shared/${token}`);
  if (!isCurrent()) return;
  document.title = `${r.title} · Recipe Box`;
  const here = `/s/${token}`;

  let action;
  if (r.is_mine) {
    action = `<a class="btn primary" href="#/recipe/${r.recipe_id}" data-link>${icon('book')} Open in my recipes</a>`;
  } else if (state.user) {
    action = `<button class="btn primary" id="save">${icon('plus')} Save to my recipe box</button>`;
  } else {
    action = `
      <a class="btn primary" href="#/signup?next=${encodeURIComponent(here)}" data-link>${icon('plus')} Save it: create a free account</a>
      <a class="btn" href="#/login?next=${encodeURIComponent(here)}" data-link>I have an account</a>`;
  }
  const banner = `<div class="notice info shared-banner">${icon('share')}<div style="flex:1">
      ${r.is_mine ? 'This is how your shared recipe looks to others.' : `<strong>${esc(r.shared_by)}</strong> shared this recipe with you.`}
    </div></div>`;
  app.className = '';
  app.innerHTML = readonlyRecipeHtml(r, { banner, action });

  const save = app.querySelector('#save');
  if (save) {
    save.onclick = async () => {
      save.classList.add('loading');
      save.disabled = true;
      try {
        const { recipe } = await api(`/api/shared/${token}/save`, { method: 'POST' });
        toast('Saved to your recipe box');
        navigate(`/recipe/${recipe.id}`);
      } catch (e) {
        toast(e.message, { error: true });
        save.classList.remove('loading');
        save.disabled = false;
      }
    };
  }
}
