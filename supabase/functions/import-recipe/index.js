// Reads a recipe from a web page for a signed-in user.
// POST { url }           -> visit the link and extract the recipe
// POST { url, html }     -> extract from page HTML sent by the bookmark button
// POST { image: url }    -> download a recipe photo, returned as { type, base64 }
import { extractRecipeFromHtml } from '../_shared/html.js';
import { safeFetch, FetchError } from '../_shared/fetch.js';
import { CORS, json, currentUserId } from '../_shared/http.js';

const IMAGE_TYPES = [
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['image/gif', (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ['image/webp', (b) => b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50],
];
const sniff = (b) => (b.length > 12 ? IMAGE_TYPES.find(([, t]) => t(b))?.[0] : null);

const BLOCKED = "That website doesn't let other apps read its pages. Open the recipe in your browser, copy the recipe text, and use \"Paste text\" instead. On a computer you can also use the \"Save to Recipe Box\" bookmark button (see Add recipe \u2192 Even faster ways).";
const NOT_FOUND = "We couldn't find a recipe on that page. If the recipe is there, copy its text and use \"Paste text\" instead.";

function pickUrl(raw) {
  raw = String(raw ?? '').trim().slice(0, 3000);
  const found = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (found) return found[0];
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw)) return 'https://' + raw;
  return raw;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Not found.' }, 404);
  if (!(await currentUserId(req))) return json({ error: 'Please log in.' }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'Invalid request.' }, 400); }

  try {
    if (body.image) {
      const res = await safeFetch(body.image, { maxBytes: 10 * 1024 * 1024, timeoutMs: 15000, accept: 'image/*' });
      const type = res.status === 200 ? sniff(res.body) : null;
      if (!type) return json({ error: "Couldn't download that picture." }, 422);
      let bin = '';
      for (let i = 0; i < res.body.length; i += 0x8000) bin += String.fromCharCode(...res.body.subarray(i, i + 0x8000));
      return json({ type, base64: btoa(bin) });
    }

    if (typeof body.html === 'string') {
      const url = String(body.url ?? '');
      if (!body.html || !/^https?:\/\//i.test(url)) return json({ error: 'Nothing was received from that page.' }, 400);
      const draft = extractRecipeFromHtml(body.html.slice(0, 8 * 1024 * 1024), url);
      if (!draft.found) return json({ error: "We couldn't find a recipe on that page. Try copying the recipe text and using \"Paste text\"." }, 422);
      return json({ draft: { ...draft, source_type: 'url' } });
    }

    const url = pickUrl(body.url);
    if (!url) return json({ error: 'Please paste a link to a recipe.' }, 400);
    const page = await safeFetch(url);
    if ([401, 402, 403, 429, 503].includes(page.status)) return json({ error: BLOCKED }, 502);
    if (page.status >= 400) return json({ error: `That website returned an error (${page.status}). Check the link and try again.` }, 502);
    if (!/html|xml|text\/plain/i.test(page.contentType) && sniff(page.body)) {
      return json({ error: 'That link is a picture. Use "Choose photos" to scan a picture of a recipe.' }, 400);
    }
    const html = new TextDecoder().decode(page.body);
    const draft = extractRecipeFromHtml(html, page.url);
    if (!draft.found) return json({ error: NOT_FOUND }, 422);
    return json({ draft: { ...draft, source_type: 'url' } });
  } catch (e) {
    if (e instanceof FetchError) return json({ error: e.message }, e.status || 400);
    console.error(e);
    return json({ error: 'Something went wrong reading that page. Please try again.' }, 500);
  }
});
