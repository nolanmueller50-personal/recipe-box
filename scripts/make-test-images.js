// Renders sample recipe cards to images for the OCR tests.
// recipe-card.png: clean printed card. recipe-photo.jpg: tilted, shaded, like a phone photo.
import { chromium } from 'playwright';
import fs from 'node:fs';

fs.mkdirSync('test/fixtures', { recursive: true });

const card = `
<div class="card">
  <h1>Chewy Oatmeal Cookies</h1>
  <p class="meta">Makes 24 cookies · Prep time: 15 minutes · Bake time: 12 minutes</p>
  <h2>Ingredients</h2>
  <ul>
    <li>1 cup butter, softened</li>
    <li>1 cup packed brown sugar</li>
    <li>1/2 cup white sugar</li>
    <li>2 eggs</li>
    <li>1 teaspoon vanilla extract</li>
    <li>1 1/2 cups all-purpose flour</li>
    <li>1 teaspoon baking soda</li>
    <li>3 cups old-fashioned oats</li>
  </ul>
  <h2>Directions</h2>
  <ol>
    <li>Preheat the oven to 350 degrees F.</li>
    <li>Cream the butter and both sugars until fluffy. Beat in the eggs and vanilla.</li>
    <li>Stir in the flour and baking soda, then fold in the oats.</li>
    <li>Drop spoonfuls onto a baking sheet and bake for 10 to 12 minutes.</li>
  </ol>
</div>`;

const css = `
  body { margin: 0; background: #ddd; }
  .card { width: 760px; padding: 40px 50px; background: #fffdf6; font-family: Georgia, serif; color: #222; }
  h1 { font-size: 40px; margin: 0 0 8px; }
  h2 { font-size: 28px; margin: 26px 0 8px; }
  .meta { font-size: 20px; color: #444; }
  li { font-size: 23px; line-height: 1.5; }
`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 860, height: 1100 }, deviceScaleFactor: 1.5 });
await page.setContent(`<style>${css}</style>${card}`);
await page.locator('.card').screenshot({ path: 'test/fixtures/recipe-card.png' });

// A "phone photo": tilted, uneven light, darker background around the card.
await page.setViewportSize({ width: 1000, height: 1300 });
await page.setContent(`<style>${css}
  body { background: radial-gradient(circle at 30% 20%, #8a7a66, #3b3026); padding: 60px; }
  .card { transform: rotate(-2.5deg); box-shadow: 0 10px 30px rgba(0,0,0,.5);
          background: linear-gradient(120deg, #fffaf0 0%, #efe6d2 60%, #ddd2bb 100%); }
</style>${card}`);
await page.screenshot({ path: 'test/fixtures/recipe-photo.jpg', type: 'jpeg', quality: 80, fullPage: true });
await browser.close();
console.log('test images written to test/fixtures');
