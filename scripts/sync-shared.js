// The cloud functions can only bundle files inside supabase/functions, so keep
// a copy of the shared recipe helpers there. Run before deploying (npm run deploy does).
import fs from 'node:fs';
const src = 'public/js/lib/recipe-utils.js';
const dest = 'supabase/functions/_shared/recipe-utils.js';
fs.writeFileSync(dest, '// AUTO-COPIED from public/js/lib/recipe-utils.js by scripts/sync-shared.js. Edit the original.\n' + fs.readFileSync(src, 'utf8'));
console.log('synced', dest);
