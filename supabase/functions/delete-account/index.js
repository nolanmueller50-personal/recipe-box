// Permanently deletes the signed-in user's account, recipes and photos.
// (The website asks for the password again before calling this.)
import { createClient } from '@supabase/supabase-js';
import { CORS, json, currentUserId } from '../_shared/http.js';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Not found.' }, 404);
  const userId = await currentUserId(req);
  if (!userId) return json({ error: 'Please log in.' }, 401);

  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  // Remove the user's photos (storage isn't cleaned up by deleting the account).
  for (;;) {
    const { data: files, error } = await admin.storage.from('photos').list(userId, { limit: 1000 });
    if (error || !files?.length) break;
    await admin.storage.from('photos').remove(files.map((f) => `${userId}/${f.name}`));
    if (files.length < 1000) break;
  }
  // Deleting the user removes their recipes, categories, journal and list (on delete cascade).
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return json({ error: "Couldn't delete the account. Please try again." }, 500);
  return json({ ok: true });
});
