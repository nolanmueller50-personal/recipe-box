// Makes test/fixtures/google-drive-export.zip: a zip like the one Google Drive
// gives you when you download a folder of Google Docs (they become .docx files).
// Usage: node scripts/make-test-docs.js
import fs from 'node:fs';
import JSZip from 'jszip';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, LevelFormat, AlignmentType } from 'docx';

const numbering = {
  config: [
    { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '●', alignment: AlignmentType.LEFT }] },
    { reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT }] },
  ],
};
const p = (text, opts = {}) => new Paragraph({ children: [new TextRun(text)], ...opts });
const bullet = (text) => p(text, { numbering: { reference: 'bullets', level: 0 } });
const step = (text) => p(text, { numbering: { reference: 'steps', level: 0 } });
const doc = (children) => Packer.toBuffer(new Document({ numbering, sections: [{ children }] }));

const photo = fs.readFileSync('test/fixtures/recipe-photo.jpg');

const lasagna = await doc([
  p("Grandma's Lasagna", { heading: HeadingLevel.TITLE }),
  p('The one we make every Christmas Eve.'),
  p('Serves 8'),
  new Paragraph({ children: [new ImageRun({ type: 'jpg', data: photo, transformation: { width: 320, height: 240 } })] }),
  p('Ingredients', { heading: HeadingLevel.HEADING_1 }),
  bullet('1 lb lasagna noodles'),
  bullet('2 lb ground beef'),
  bullet('1 (24 oz) jar marinara sauce'),
  bullet('15 oz ricotta cheese'),
  bullet('3 cups shredded mozzarella'),
  p('Directions', { heading: HeadingLevel.HEADING_1 }),
  step('Boil the noodles until just tender.'),
  step('Brown the beef and stir in the sauce.'),
  step('Layer noodles, sauce, ricotta and mozzarella. Repeat twice.'),
  step('Bake at 375°F for 45 minutes.'),
]);

// No title inside the document: the name comes from the file name.
const bananaBread = await doc([
  p('Ingredients', { heading: HeadingLevel.HEADING_2 }),
  bullet('3 ripe bananas, mashed'),
  bullet('1/3 cup melted butter'),
  bullet('3/4 cup sugar'),
  bullet('1 egg'),
  bullet('1 1/2 cups flour'),
  p('For the topping:'),
  bullet('2 tbsp brown sugar'),
  p('Instructions', { heading: HeadingLevel.HEADING_2 }),
  step('Heat the oven to 350°F.'),
  step('Mix everything together and pour into a loaf pan.'),
  step('Sprinkle with the topping and bake for 60 minutes.'),
]);

// Just a note, not a real recipe: kept whole in the notes.
const scribbles = await doc([
  p('Dad said the secret is to let the dough rest overnight.'),
  p('Ask Aunt Linda about her pie crust next time we visit.'),
]);

const icedTea = 'Sweet Iced Tea\n\nIngredients\n8 tea bags\n1 cup sugar\n2 quarts water\n\nInstructions\n1. Boil 4 cups of the water and steep the tea for 5 minutes.\n2. Stir in the sugar, add the rest of the water and chill.\n';

const zip = new JSZip();
const folder = zip.folder('Family Recipes');
folder.file("Grandma's Lasagna.docx", lasagna);
folder.file('Banana Bread.docx', bananaBread);
folder.file('Scribbles.docx', scribbles);
folder.file('Sweet Iced Tea.txt', icedTea);
folder.file('~$andma Lasagna.docx', Buffer.from('word lock file')); // Word's temporary file
folder.file('Old scan.pdf', Buffer.from('%PDF-1.4 not really'));
fs.writeFileSync('test/fixtures/google-drive-export.zip', await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
fs.writeFileSync('test/fixtures/Chocolate Chip Cookies.docx', await doc([
  p('Chocolate Chip Cookies', { heading: HeadingLevel.TITLE }),
  p('Ingredients', { heading: HeadingLevel.HEADING_1 }),
  bullet('2 1/4 cups flour'),
  bullet('1 cup butter, softened'),
  bullet('2 cups chocolate chips'),
  p('Directions', { heading: HeadingLevel.HEADING_1 }),
  step('Cream the butter and sugar.'),
  step('Mix in the flour, then the chips.'),
  step('Bake at 375°F for 10 minutes.'),
]));
console.log('wrote test/fixtures/google-drive-export.zip and test/fixtures/Chocolate Chip Cookies.docx');
