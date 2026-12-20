# Recipe Box

A personal recipe website. Save recipes from any website without the ads and life stories, scan recipe cards and cookbook pages with your phone, and keep everything organized.

## What it does

**Add recipes in many ways**
- **Paste a link.** Pulls just the ingredients, steps, times, servings and photo from a recipe website.
- **Take a photo, or choose photos from your library.** Reads printed recipes (multi-page is fine). The photo is saved with the recipe so you can always look at the original.
- **Save a photo only.** For handwritten cards: keep the picture and type in the name.
- **Paste text.** From an email, text, Facebook post, or a whole copied web page (it skips the story, comments and nutrition facts).
- **Type it in.**
- **Phone Share button** (Android, after adding the site to the home screen) and a **"Save to Recipe Box" bookmark button** for computers. The bookmark button also works on sites that block link importing.
- **Restore a backup.**

**Use and personalize recipes**
- Star ratings, favorites, and categories (a recipe can be in several).
- Edit anything. The original version is kept, so you can view it or restore it any time.
- "Make a copy" to try a variation.
- My notes (saves automatically) and a cooking journal: each time you make it, record the date, a rating and how it turned out.
- Scale ingredients (½× to 3×), check off ingredients and steps as you go.
- Cooking mode: one big step at a time, keeps the screen awake, swipe or tap to move.
- Shopping list built from recipes, grouped by recipe and easy to share by text.
- Search by name, ingredient or notes; sort by newest, A–Z, rating or recently cooked.
- Print-friendly recipe pages, and sharing a recipe as text.
- Accounts with private data: each person only sees their own recipes.
- Backup download that includes photos.

## Running it

Needs [Node.js](https://nodejs.org) 22.13 or newer.

```
npm install
npm start
```

Then open http://localhost:3000.

### Settings (environment variables)

| Setting | What it does |
|---|---|
| `PORT` | Port to listen on (default 3000). |
| `DATA_DIR` | Where the database and photos are stored (default `./data`). **Back this folder up.** |
| `ANTHROPIC_API_KEY` | Optional. Turns on Claude for reading photos (much better, and works with handwriting) and for pages and text the built-in reader can't understand. Without it, the free built-in text recognition is used. |
| `CLAUDE_MODEL` | Optional. Claude model to use (default `claude-opus-5-5`). |
| `ALLOW_SIGNUPS` | Set to `false` to stop new accounts from being created once your family has signed up. |
| `NODE_ENV=production` / `COOKIE_SECURE=true` | Use secure cookies (set this when the site is served over https). |
| `TRUST_PROXY` | Set to `true` when running behind a hosting provider's proxy (Render, Railway, Fly, etc.). |

### Forgot password

There's no email service, so passwords are reset from the server:

```
npm run reset-password -- dad@example.com "new password here"
```

## Tests

```
npm test        # parsers and API (43 tests)
npm run e2e     # real-browser user scenarios on desktop, phone and tablet sizes (34 steps)
```

`npm run e2e` needs the test browser once: `npx playwright install chromium`. Screenshots are saved to `e2e/screenshots/`.

## How it's built

- `server/`: Express app with Node's built-in SQLite. No database server to install.
  - `import/html.js`: reads recipes from web pages (schema.org data, microdata, recipe-card plugins, headings).
  - `import/text.js`: turns pasted or scanned text into a recipe.
  - `import/ocr.js`: free text recognition (Tesseract).
  - `import/ai.js`: optional Claude reader.
  - `import/fetch.js`: safe link fetching (blocks private network addresses, size and time limits).
- `public/`: the website (plain JavaScript, no build step). Installable on phones as an app.

### Notes on link importing
Some big recipe sites (for example Allrecipes, Serious Eats, NYT Cooking) refuse requests that don't come from a person's browser, so "Paste a link" can't read them. For those, use the bookmark button on a computer, or copy the recipe text and use "Paste text".
