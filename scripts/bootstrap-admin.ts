import 'dotenv/config';
import { loadDatabaseConfig } from '../src/config/env.js';
import { ScryptPasswordHasher } from '../src/infra/auth/password-hasher.js';
import { createDatabase } from '../src/infra/db/client.js';

const config = loadDatabaseConfig();
const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const displayName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Administrator';
if (!email || !password || password.length < 12) {
  throw new Error(
    'Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (minimum 12 characters).',
  );
}

const sql = createDatabase(config.databaseUrl, config.databaseSsl);
const passwordHash = await new ScryptPasswordHasher().hash(password);

try {
  await sql.begin(async (tx) => {
    const rows = await tx<{ userId: string }[]>`
      insert into public.app_accounts (email, password_hash)
      values (${email}::citext, ${passwordHash})
      on conflict (email) do update
      set password_hash = excluded.password_hash, updated_at = now()
      returning id as user_id
    `;
    const userId = rows[0]?.userId;
    if (!userId) throw new Error('Administrator account could not be created.');
    await tx`
      insert into public.profiles (user_id, display_name, role)
      values (${userId}::uuid, ${displayName}, 'admin')
      on conflict (user_id) do update
      set display_name = excluded.display_name, role = 'admin', disabled_at = null,
          updated_at = now()
    `;
    await tx`
      update public.auth_sessions
      set revoked_at = coalesce(revoked_at, now())
      where user_id = ${userId}::uuid
    `;
  });
  console.log(`Administrator ready: ${email}`);
} finally {
  await sql.end({ timeout: 5 });
}
