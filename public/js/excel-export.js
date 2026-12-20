// Export every recipe to an Excel workbook that stays useful without this app:
// an "All recipes" table (sortable, filterable, each name links to its tab), then
// one tab per recipe with its picture, ingredients, steps, notes, journal and
// any original scanned photos.
import { exportForSpreadsheet } from './backend.js';
import { isHeading, headingText, formatMinutes } from './lib/recipe-utils.js';

const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const EXCELJS_SRI = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';

let loading;
function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = EXCELJS_URL;
    s.integrity = EXCELJS_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve(window.ExcelJS);
    s.onerror = () => { loading = null; reject(new Error("Couldn't load the spreadsheet maker. Check your internet connection and try again.")); };
    document.head.appendChild(s);
  });
  return loading;
}

const ACCENT = 'FFB9532C';
const SOFT = 'FFFBEFE9';
const INK = 'FF2B2420';
const MUTED = 'FF7A6E66';

const stars = (n) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');
const dateText = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

/** Excel tab names: max 31 characters, unique, none of \ / ? * [ ] : (straight ' becomes ’) */
function makeSheetNamer() {
  const used = new Set(['all recipes']);
  return (title) => {
    const base = (title || 'Recipe').replace(/'/g, '’').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Recipe';
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 27 - String(i).length)} (${i})`;
    used.add(name.toLowerCase());
    return name;
  };
}

/** Shrink a photo so the workbook stays a reasonable size. */
async function photoForSheet(blob, maxSide) {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    return { base64: canvas.toDataURL('image/jpeg', 0.8), width: w, height: h };
  } catch {
    return null;
  }
}

// Rough row height so wrapped text is readable in Excel, Google Sheets and Numbers.
const fitHeight = (text, charsPerLine, lineHeight = 16) => {
  const lines = String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / charsPerLine)), 0);
  return Math.max(lineHeight + 4, lines * lineHeight + 4);
};

export async function exportRecipesToExcel({ ownerName = '', onProgress } = {}) {
  const ExcelJS = await loadExcelJS();
  const recipes = await exportForSpreadsheet((i, n) => onProgress?.(`Gathering recipes… ${i + 1} of ${n}`));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Recipe Box';
  wb.created = new Date();
  const title = ownerName ? `${ownerName}'s Recipes` : 'My Recipes';

  // ---------- All recipes ----------
  const index = wb.addWorksheet('All recipes', { views: [{ state: 'frozen', ySplit: 4 }], properties: { tabColor: { argb: ACCENT } } });
  index.columns = [
    { key: 'title', width: 38 }, { key: 'cats', width: 24 }, { key: 'rating', width: 11 }, { key: 'fav', width: 9 },
    { key: 'servings', width: 14 }, { key: 'prep', width: 11 }, { key: 'cook', width: 11 }, { key: 'total', width: 11 },
    { key: 'made', width: 9 }, { key: 'last', width: 14 }, { key: 'from', width: 26 }, { key: 'added', width: 14 },
  ];
  index.getCell('A1').value = title;
  index.getCell('A1').font = { name: 'Georgia', size: 20, bold: true, color: { argb: INK } };
  index.getRow(1).height = 30;
  index.getCell('A2').value = `${recipes.length} recipe${recipes.length === 1 ? '' : 's'}, exported ${dateText(new Date().toISOString())} from Recipe Box. Click a recipe name to open its tab. Use the arrows in the header row to sort or filter.`;
  index.getCell('A2').font = { italic: true, color: { argb: MUTED } };
  const head = index.getRow(4);
  head.values = ['Recipe', 'Categories', 'Rating', 'Favorite', 'Servings', 'Prep', 'Cook', 'Total time', 'Times made', 'Last made', 'From', 'Added'];
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ACCENT } };
  head.alignment = { vertical: 'middle' };
  head.height = 22;

  const nameSheet = makeSheetNamer();
  const sheetNames = recipes.map((r) => nameSheet(r.title));

  recipes.forEach((r, i) => {
    const lastMade = r.cooks[0]?.cooked_on;
    const row = index.addRow({
      title: { text: r.title, hyperlink: `#'${sheetNames[i]}'!A1` },
      cats: r.categories.join(', '),
      rating: stars(r.rating),
      fav: r.favorite ? '♥' : '',
      servings: r.servings || '',
      prep: formatMinutes(r.prep_minutes) || '',
      cook: formatMinutes(r.cook_minutes) || '',
      total: formatMinutes(r.total_minutes || ((r.prep_minutes || 0) + (r.cook_minutes || 0))) || '',
      made: r.cooks.length || '',
      last: lastMade ? dateText(lastMade) : '',
      from: r.source_url ? { text: r.source_name || new URL(r.source_url).hostname.replace(/^www\./, ''), hyperlink: r.source_url } : (r.source_name || ''),
      added: dateText(r.created_at),
    });
    row.getCell('title').font = { color: { argb: ACCENT }, underline: true, bold: true };
    if (r.source_url) row.getCell('from').font = { color: { argb: ACCENT }, underline: true };
    row.getCell('rating').font = { color: { argb: 'FFE0A020' } };
    row.getCell('fav').font = { color: { argb: ACCENT } };
    row.alignment = { vertical: 'top', wrapText: true };
    if (i % 2) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } };
  });
  if (recipes.length) index.autoFilter = { from: 'A4', to: `L${4 + recipes.length}` };

  // ---------- one tab per recipe ----------
  for (const [i, r] of recipes.entries()) {
    onProgress?.(`Building spreadsheet… ${i + 1} of ${recipes.length}`);
    const ws = wb.addWorksheet(sheetNames[i], { views: [{ showGridLines: false }] });
    ws.columns = [{ width: 13 }, { width: 70 }, { width: 3 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }];
    const TEXT_CHARS = 78; // characters that fit on one line of column B

    const back = ws.getCell('A1');
    back.value = { text: '← All recipes', hyperlink: "#'All recipes'!A1" };
    back.font = { color: { argb: ACCENT }, underline: true };

    ws.getCell('A2').value = r.title;
    ws.mergeCells('A2:B2');
    ws.getCell('A2').font = { name: 'Georgia', size: 18, bold: true, color: { argb: INK } };
    ws.getCell('A2').alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(2).height = fitHeight(r.title, 45, 26);

    let row = 3;
    const put = (label, value, opts = {}) => {
      if (value === '' || value == null) return;
      const l = ws.getCell(`A${row}`);
      const v = ws.getCell(`B${row}`);
      l.value = label;
      l.font = { bold: true, color: { argb: MUTED } };
      l.alignment = { vertical: 'top' };
      v.value = value;
      v.alignment = { wrapText: true, vertical: 'top' };
      if (opts.font) v.font = opts.font;
      ws.getRow(row).height = fitHeight(typeof value === 'string' ? value : value.text, TEXT_CHARS);
      row++;
    };
    if (r.description) {
      const d = ws.getCell(`A${row}`);
      d.value = r.description;
      ws.mergeCells(`A${row}:B${row}`);
      d.alignment = { wrapText: true, vertical: 'top' };
      d.font = { italic: true, color: { argb: MUTED } };
      ws.getRow(row).height = fitHeight(r.description, TEXT_CHARS + 12);
      row++;
    }
    row++;
    put('Categories', r.categories.join(', '));
    put('My rating', stars(r.rating), { font: { color: { argb: 'FFE0A020' }, size: 13 } });
    put('Favorite', r.favorite ? '♥ Yes' : '');
    put('Servings', r.servings);
    put('Prep', formatMinutes(r.prep_minutes));
    put('Cook', formatMinutes(r.cook_minutes));
    put('Total', formatMinutes(r.total_minutes));
    if (r.source_url) put('From', { text: r.source_name || r.source_url, hyperlink: r.source_url }, { font: { color: { argb: ACCENT }, underline: true } });
    else put('From', r.source_name);
    put('Added', dateText(r.created_at));
    if (!r.imageBlob && r.imageUrl) put('Picture', { text: 'Open picture', hyperlink: r.imageUrl }, { font: { color: { argb: ACCENT }, underline: true } });

    // Picture beside the details.
    let pictureRows = 0;
    if (r.imageBlob) {
      const pic = await photoForSheet(r.imageBlob, 420);
      if (pic) {
        const id = wb.addImage({ base64: pic.base64, extension: 'jpeg' });
        const w = 300;
        const h = Math.round(pic.height * (w / pic.width));
        ws.addImage(id, { tl: { col: 3, row: 1 }, ext: { width: w, height: h } });
        pictureRows = 2 + Math.ceil(h / 20); // rows are about 20px tall
      }
    }
    row = Math.max(row, pictureRows) + 1; // leave room for the picture

    const section = (text) => {
      const c = ws.getCell(`A${row}`);
      c.value = text;
      ws.mergeCells(`A${row}:B${row}`);
      c.font = { name: 'Georgia', size: 14, bold: true, color: { argb: ACCENT } };
      c.border = { bottom: { style: 'thin', color: { argb: ACCENT } } };
      ws.getRow(row).height = 24;
      row += 1;
    };

    section('Ingredients');
    if (!r.ingredients.length) put('', 'None listed');
    for (const line of r.ingredients) {
      if (isHeading(line)) {
        const c = ws.getCell(`B${row}`);
        c.value = headingText(line);
        c.font = { bold: true };
        row++;
        continue;
      }
      ws.getCell(`A${row}`).value = '•';
      ws.getCell(`A${row}`).alignment = { horizontal: 'right', vertical: 'top' };
      const c = ws.getCell(`B${row}`);
      c.value = line;
      c.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(row).height = fitHeight(line, TEXT_CHARS);
      row++;
    }
    row++;

    section('Instructions');
    if (!r.instructions.length) put('', 'None listed');
    let n = 0;
    for (const line of r.instructions) {
      if (isHeading(line)) {
        const c = ws.getCell(`B${row}`);
        c.value = headingText(line);
        c.font = { bold: true };
        row++;
        continue;
      }
      const num = ws.getCell(`A${row}`);
      num.value = `${++n}.`;
      num.font = { bold: true, color: { argb: ACCENT } };
      num.alignment = { horizontal: 'right', vertical: 'top' };
      const c = ws.getCell(`B${row}`);
      c.value = line;
      c.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(row).height = fitHeight(line, TEXT_CHARS) + 4;
      row++;
    }

    if (r.notes) {
      row++;
      section('My notes');
      const c = ws.getCell(`A${row}`);
      c.value = r.notes;
      ws.mergeCells(`A${row}:B${row}`);
      c.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(row).height = fitHeight(r.notes, TEXT_CHARS + 12);
      row++;
    }

    if (r.cooks.length) {
      row++;
      section(`Cooking journal (made ${r.cooks.length} time${r.cooks.length === 1 ? '' : 's'})`);
      for (const c of r.cooks) {
        ws.getCell(`A${row}`).value = dateText(c.cooked_on);
        ws.getCell(`A${row}`).alignment = { vertical: 'top' };
        const text = [stars(c.rating), c.note].filter(Boolean).join('  ');
        const v = ws.getCell(`B${row}`);
        v.value = text;
        v.alignment = { wrapText: true, vertical: 'top' };
        ws.getRow(row).height = fitHeight(text, TEXT_CHARS);
        row++;
      }
    }

    // Original scanned pages (e.g. a handwritten card), big enough to read.
    if (r.scanBlobs.length) {
      row++;
      section(r.scanBlobs.length > 1 ? 'Original photos' : 'Original photo');
      for (const blob of r.scanBlobs) {
        const pic = await photoForSheet(blob, 1100);
        if (!pic) continue;
        const w = 560;
        const h = Math.round(pic.height * (w / pic.width));
        const id = wb.addImage({ base64: pic.base64, extension: 'jpeg' });
        ws.addImage(id, { tl: { col: 0, row: row - 1 }, ext: { width: w, height: h } });
        row += Math.ceil(h / 20) + 2; // default rows are 20px tall
      }
    }
    ws.pageSetup = { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } };
  }

  onProgress?.('Saving spreadsheet…');
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
