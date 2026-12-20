// Reset a user's password from the server's command line.
// Usage: node scripts/reset-password.js dad@example.com "new password"
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { openDb } from '../server/db.js';

const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
  console.log('Usage: node scripts/reset-password.js <email> <new password (8+ characters)>');
  process.exit(1);
}
const db = openDb(path.join(process.env.DATA_DIR || path.resolve('data'), 'recipes.db'));
const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase());
if (!user) {
  console.log(`No account found for ${email}`);
  process.exit(1);
}
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 11), user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`Password updated for ${email}. They'll need to log in again on every device.`);
