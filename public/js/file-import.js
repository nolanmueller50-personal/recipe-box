// Read many recipe files at once: Word documents (.docx, which is what Google Drive
// gives you when you download Google Docs), plain text, and .zip files of them.
import { loadScript } from './load-script.js';
import { parseRecipeText } from './lib/text-parse.js';

const MAMMOTH = ['https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js', 'sha384-bQoq4ieEm8Csj50AInBmWbAeEP4t5EXnDZS9LUXf3XyBh09kWLkOpaMb7BxarpIL', 'mammoth'];
const JSZIP = ['https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js', 'sha384-DdGlNq+wVXAn83gXqwyeFHB7iyXy6L0rLrNzgDmhKWPjiJLg9vj6qosYmZmkMfQ+', 'JSZip'];

const MAX_FILES = 1000;
const MAX_FILE_BYTES = 30 * 1024 * 1024;

const kindOf = (name) => {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'docx') return 'docx';
  if (ext === 'txt' || ext === 'md' || ext === 'text') return 'text';
  if (ext === 'zip') return 'zip';
  return null;
};
const baseName = (name) => name.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/^copy of\s+/i, '').trim();
// Names Google Drive and Word give documents nobody named.
const GENERIC_NAME = /^(untitled( document)?|document\s*\d*|new document|doc\d*|recipe)$/i;
// A first line that reads like a sentence isn't a title ("Dad said the secret is...").
const sentenceLike = (t) => t.split(/\s+/).length > 8 || /[.!?]$/.test(t);
const unsupported = (name) => (/\.(doc|pdf|pages|odt|rtf)$/i.test(name)
  ? 'this file type isn\u2019t supported yet (save it as .docx or .txt)'
  : 'not a Word or text file');
// Skip hidden files and Word's temporary "~$..." files.
const junk = (name) => {
  const leaf = name.split(/[\\/]/).pop();
  return !leaf || leaf.startsWith('.') || leaf.startsWith('~$') || /(^|\/)__MACOSX\//.test(name);
};

/** Turn the HTML that mammoth makes from a Word file into lines of text, plus the first picture. */
function htmlToLines(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines = [];
  const walk = (parent) => {
    for (const node of parent.children) {
      const tag = node.tagName;
      if (/^(H[1-6]|P)$/.test(tag)) {
        const t = node.textContent.trim();
        if (t) lines.push(t);
      } else if (tag === 'UL' || tag === 'OL') {
        for (const li of node.children) {
          if (li.tagName !== 'LI') continue;
          const own = [...li.childNodes]
            .filter((c) => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)))
            .map((c) => c.textContent).join('').trim();
          if (own) lines.push(`• ${own}`);
          walk({ children: [...li.children].filter((c) => /^(UL|OL)$/.test(c.tagName)) });
        }
      } else if (tag === 'TABLE') {
        for (const tr of node.querySelectorAll('tr')) {
          const cells = [...tr.children].map((td) => td.textContent.trim()).filter(Boolean);
          if (cells.length) lines.push(cells.join(' '));
        }
      } else {
        walk(node);
      }
    }
  };
  walk(doc.body);
  const img = [...doc.querySelectorAll('img')].map((i) => i.getAttribute('src')).find((s) => /^data:image\/(png|jpe?g|gif|webp)/i.test(s || ''));
  return { text: lines.join('\n'), image: img || null };
}

async function dataUrlToBlob(url) {
  return (await fetch(url)).blob();
}

/** Make a recipe draft from a document's text. Nothing is lost: if the recipe can't be
 *  split into ingredients and steps, the whole text goes into the notes. */
function draftFrom(name, text) {
  const draft = parseRecipeText(text);
  const fileTitle = baseName(name);
  const firstLine = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  const parsedOk = draft.title && draft.title.length <= 90 && !sentenceLike(firstLine === draft.title || firstLine.startsWith(draft.title) ? firstLine : draft.title);
  if (!parsedOk && fileTitle && !GENERIC_NAME.test(fileTitle)) draft.title = fileTitle;
  if (!draft.title) draft.title = 'Untitled recipe';
  const problems = [];
  if (!draft.ingredients.length) problems.push('no ingredients found');
  if (!draft.instructions.length) problems.push('no steps found');
  if (problems.length && text.trim()) {
    draft.notes = [draft.notes, 'Full text of the original document:', text.trim()].filter(Boolean).join('\n\n');
  }
  return { draft, problems };
}

/**
 * Read the chosen files. Returns { items: [{ name, draft, problems, imageBlob }], skipped: [{ name, reason }] }.
 */
export async function readRecipeFiles(fileList, onProgress) {
  const entries = []; // { name, size, read: () => Promise<ArrayBuffer|string> }
  const skipped = [];

  for (const file of fileList) {
    const kind = kindOf(file.name);
    if (kind === 'zip') {
      onProgress?.(`Opening ${file.name}…`);
      const JSZip = await loadScript(...JSZIP);
      let zip;
      try { zip = await JSZip.loadAsync(file); } catch { skipped.push({ name: file.name, reason: "couldn't open this zip file" }); continue; }
      for (const entry of Object.values(zip.files)) {
        if (entry.dir || junk(entry.name)) continue;
        const k = kindOf(entry.name);
        if (!k || k === 'zip') { skipped.push({ name: entry.name, reason: unsupported(entry.name) }); continue; }
        entries.push({ name: entry.name, kind: k, read: () => entry.async(k === 'docx' ? 'arraybuffer' : 'string') });
      }
    } else if (kind) {
      if (junk(file.name)) continue;
      if (file.size > MAX_FILE_BYTES) { skipped.push({ name: file.name, reason: 'file is too large' }); continue; }
      entries.push({ name: file.name, kind, read: () => (kind === 'docx' ? file.arrayBuffer() : file.text()) });
    } else {
      skipped.push({ name: file.name, reason: unsupported(file.name) });
    }
  }
  if (entries.length > MAX_FILES) {
    for (const e of entries.splice(MAX_FILES)) skipped.push({ name: e.name, reason: `only ${MAX_FILES} files can be imported at a time` });
  }

  const items = [];
  const mammoth = entries.some((e) => e.kind === 'docx') ? await loadScript(...MAMMOTH) : null;
  for (const [i, e] of entries.entries()) {
    onProgress?.(`Reading ${i + 1} of ${entries.length}: ${baseName(e.name)}`);
    try {
      let text;
      let image = null;
      if (e.kind === 'docx') {
        const { value } = await mammoth.convertToHtml({ arrayBuffer: await e.read() });
        ({ text, image } = htmlToLines(value));
      } else {
        text = await e.read();
      }
      if (!text.trim() && !image) { skipped.push({ name: e.name, reason: 'the document is empty' }); continue; }
      const { draft, problems } = draftFrom(e.name, text);
      items.push({ name: e.name, draft, problems, imageBlob: image ? await dataUrlToBlob(image) : null });
    } catch {
      skipped.push({ name: e.name, reason: "couldn't read this file" });
    }
  }
  items.sort((a, b) => a.draft.title.localeCompare(b.draft.title, undefined, { sensitivity: 'base' }));
  return { items, skipped };
}
