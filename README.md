# Recipe Box

A personal recipe website. Save recipes from any website without the ads and life stories, scan recipe cards and cookbook pages with your phone, and keep everything organized.

## What it does

**Add recipes in many ways**
- **Paste a link.** Pulls just the ingredients, steps, times, servings and photo from a recipe website.
- **Take a photo, or choose photos from your library.** Reads printed and typed recipes, including ones in columns and photos taken at an angle or sideways (multi-page is fine). Works with common cookbook layouts: ingredients beside or above the steps, stories before the recipe, big step numbers, and several recipes on one page (it asks which one you want). Photos can be cropped first. The photo is saved with the recipe so you can always look at the original.
- **Copy a whole web page.** For sites that block links: Select all, Copy, and use Paste text. It finds the recipe, its name and its link.
- **Fill in just one part from a photo.** When adding or editing a recipe, "Read from a photo" next to Ingredients and Instructions fills in only that box; you can crop to just that part.
- **Add a stack of cards.** Many recipe cards at once: each photo becomes a recipe (mark the back of a card so it joins the front). Printed cards can be read too. Type in the rest later with the photo on screen.
- **Save a photo only.** For handwritten cards: keep the picture and type in the name.
- **Paste text.** From an email, text, Facebook post, or a whole copied web page (it skips the story, comments and nutrition facts).
- **Import files, one or many at once.** PDFs (a single recipe or a whole cookbook, which is split into recipes; scanned PDFs go through the photo reader, up to 40 scanned pages at a time), a whole folder of Google Docs (in Google Drive, right-click the folder → Download, then choose the .zip), Word documents (.docx) or text files. Shows a checklist to review first, skips recipes you already have, and keeps the full text in the notes when a document can't be split into ingredients and steps.
- **Type it in.**
- **Phone Share button** (Android, after adding the site to the home screen) and a **"Save to Recipe Box" bookmark button** for computers. The bookmark button also works on sites that block link importing.
- **Restore a backup.**

**Use and personalize recipes**
- Star ratings, favorites, and categories (a recipe can be in several).
- Edit anything. The original version is kept, so you can view it or restore it any time. After fixing a bad scan, "Keep my version as the original" makes the corrected recipe the original. The small "Edited from the original" note can be hidden.
- "Make a copy" to try a variation.
- My notes (saves automatically) and a cooking journal: each time you make it, record the date, a rating and how it turned out.
- Scale ingredients (½× to 3×), check off ingredients and steps as you go.
- Cooking mode: one big step at a time, keeps the screen awake, swipe or tap to move. Times in a step ("bake 25 to 30 minutes") become timer buttons; several timers can run at once and stay on screen on every page. The site has to stay open for a timer to ring.
- Shopping list built from recipes. The same ingredient from different recipes is added up ("5 cups flour", with the recipes it came from underneath), or switch to a list per recipe. Easy to share by text.
- **Meal plan:** put recipes, or a few words such as "Leftovers", on the days of a week, then "Shop for this week" adds up everything you need. Until the `meal_plan` table is in the database (see `supabase/migrations/20261228000000_meal_plan.sql`), the plan is kept on each device; after that it moves to the account by itself.
- **Change many recipes at once:** Select on the Recipes page, tap recipes (or Select all), then move them to a category, also add them to one, or take them out. With Undo.
- Search by name, ingredient or notes; sort by newest, A–Z, rating or recently cooked.
- **Cards, list or names only:** switch the recipes page between big picture cards, a compact list with small photos, or just the names (one thin line each). A to Z sorting adds A, B, C… headings. The view and sort order are remembered on each device.
- **Share a recipe with a private link** (Share button on any recipe). Whoever opens it sees the recipe, even without an account, and can save their own copy with one tap. Your notes are only included if you tick the box, and "Stop sharing" turns the link off.
- **Family & friends** (button on the Recipes page). Add someone by email; once you've both added each other, you can browse each other's recipes and save copies. Private notes and cooking journals are never shown, and adding an email never reveals whether that person has an account. A badge shows when someone has added you. Filter a friend's recipes by category, or sort them by category, name, rating or newest.
- Print-friendly recipe pages, and copying a recipe as text.
- Accounts with private data: each person only sees their own recipes. Forgot-password emails.
- **Download as Excel** (Account → Backup): an "All recipes" tab you can sort and filter, where each name links to a tab for that recipe with its photo, ingredients, steps, notes, journal and original scanned photos. Opens in Excel, Google Sheets or Numbers, so recipes stay usable even without this site.
- Backup file download (includes photos) that can be restored into Recipe Box.

## Where it runs (free)

- **Website:** GitHub Pages, at https://nolanmueller50-personal.github.io/recipe-box/. Every push to `main` runs the tests and then publishes the `public/` folder (`.github/workflows/pages.yml`).
- **Accounts, recipes and photos:** a free [Supabase](https://supabase.com) project (`nlaqojnjghyorpvebndb`).
  - Postgres with row-level security, so each person can only see their own data.
  - Photos are kept in a private storage bucket.
  - Email password reset is built in.
- **Link importing:** a Supabase Edge Function (`supabase/functions/import-recipe`) fetches the recipe page and keeps only the recipe.
- **Reading photos:** text recognition (PaddleOCR PP-OCRv6, via `ppu-paddle-ocr`) runs in the browser, so it costs nothing and photos aren't sent to a reading service. The reader (about 40 MB) downloads from Hugging Face and jsDelivr the first time a device scans, then is kept on that device. Browsers that can't run it use the older Tesseract reader.

### Free-plan limits to know about
- A free Supabase project **pauses after about a week with no visits**. If the site stops working, sign in at supabase.com and click "Restore project" (nothing is lost).
- Free storage: 500 MB database and 1 GB photos, which is thousands of recipes. Photos are shrunk before upload.
- The built-in email sender only sends a few emails per hour, which is fine for password resets.
- Back up now and then: Account → Download backup (includes photos).

## Setting it up / deploying changes

Needs [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npx supabase login                                     # once
npx supabase link --project-ref nlaqojnjghyorpvebndb   # once (asks for the database password)
npm run deploy        # database tables, security rules and edge functions
npx supabase config push                               # sign-in settings (site URL, password length)
git push              # publishes the website
```

To try the website locally: `npm start`, then open http://localhost:5173. It uses the real Supabase project.

The Supabase URL and the publishable key are in `public/js/config.js`. The publishable key is meant to be public; the security rules in `supabase/migrations/` protect the data.

### Seeing who has signed up
Supabase dashboard → Authentication → Users (https://supabase.com/dashboard/project/nlaqojnjghyorpvebndb/auth/users) lists every account with its email, sign-up date and last sign-in. Names are in Table Editor → `profiles`.

### Stopping new sign-ups
Once the family has accounts: Supabase dashboard → Authentication → Sign In / Providers → turn off "Allow new users to sign up".

### Forgot password
Use "Forgot password?" on the sign-in page. An email arrives with a link that opens the site and asks for a new password.

## Tests

```
npm test        # recipe parsers (web pages, pasted text, scanned text)
npm run e2e     # real-browser user scenarios on desktop, phone and tablet sizes
```

`npm run e2e` runs against the real Supabase project. It creates test accounts and deletes them at the end. To run only some scenarios: `node e2e/run.js 4 5` (separate runs can go at the same time). It needs the test browser once: `npx playwright install chromium`. Screenshots are saved to `e2e/screenshots/`.

## How it's built

- `public/`: the whole website (plain JavaScript, no build step). Installable on phones as an app.
  - `js/backend.js`: all data access (Supabase auth, database, storage, functions).
  - `js/lib/text-parse.js`: turns pasted or scanned text into a recipe.
  - `js/ocr-worker.js`: reads photos in the background. `js/lib/straighten.js` levels tilted pages; `js/lib/ocr-layout.js` puts the text in reading order (columns); `js/lib/photo-recipe.js` works out which text is the title, ingredients and steps, and separates several recipes on a page; `js/lib/fractions.js` double-checks small fractions such as ⅓; `js/crop.js` is the crop box.
  - `js/pdf-read.js` and `js/lib/pdf-pages.js` read PDFs (with PDF.js) and split cookbooks into recipes. `js/lib/combine-shopping.js` adds up ingredients, `js/lib/step-times.js` finds times in steps, `js/timers.js` runs the timers.
  - `js/lib/categorize.js` guesses categories, `js/lib/line-diff.js` shows what was changed, `js/views/cards.js` adds a stack of cards.
- `supabase/migrations/`: tables, security rules, the new-user setup (default categories), the photo bucket, and recipe share links (`get_shared_recipe` only returns the one recipe a link points to).
- `supabase/functions/import-recipe`: reads recipes from web pages (schema.org data, microdata, recipe-card plugins, headings). It blocks private network addresses and limits size and time.
- `supabase/functions/delete-account`: deletes a user with all their photos.
- `supabase/functions/_shared/recipe-utils.js` is copied from `public/js/lib/` by `scripts/sync-shared.js` (run by `npm run deploy`).

### Notes on link importing
Some big recipe sites (for example Allrecipes, Serious Eats, NYT Cooking) refuse requests that don't come from a person's browser, so "Paste a link" can't read them. For those, use the bookmark button on a computer, or copy the recipe text and use "Paste text".
