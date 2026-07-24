import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadDatabaseConfig } from '../src/config/env.js';
import { createDatabase } from '../src/infra/db/client.js';

const MIGRATION_LOCK_NAMESPACE = 20_260_724;
const MIGRATION_LOCK_ID = 1;

const config = loadDatabaseConfig();
const sql = createDatabase(config.databaseUrl, config.databaseSsl);

try {
  await sql`
    create table if not exists public.schema_migrations (
      filename text primary key,
      applied_at timestamptz not null default now()
    )
  `;

  const files = (await readdir(resolve('migrations')))
    .filter((filename) => filename.endsWith('.sql'))
    .sort();

  for (const filename of files) {
    const migration = await readFile(resolve('migrations', filename), 'utf8');

    const applied = await sql.begin(async (transaction) => {
      await transaction`
        select pg_advisory_xact_lock(
          ${MIGRATION_LOCK_NAMESPACE},
          ${MIGRATION_LOCK_ID}
        )
      `;

      const rows = await transaction<{ exists: boolean }[]>`
        select exists(
          select 1
          from public.schema_migrations
          where filename = ${filename}
        ) as exists
      `;

      if (rows[0]?.exists) return false;

      await transaction.unsafe(migration);
      await transaction`
        insert into public.schema_migrations (filename)
        values (${filename})
      `;
      return true;
    });

    if (applied) console.log(`Applied migration: ${filename}`);
  }

  console.log('Database migrations completed.');
} finally {
  await sql.end({ timeout: 5 });
}
