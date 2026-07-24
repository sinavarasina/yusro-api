import postgres, { type Sql } from 'postgres';

export type Database = Sql<Record<string, never>>;

let singleton: Database | null = null;

export function createDatabase(databaseUrl: string, ssl: boolean): Database {
  return postgres(databaseUrl, {
    max: 3,
    prepare: false,
    connect_timeout: 10,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    ssl: ssl ? 'require' : false,
    transform: postgres.camel,
  });
}

export function getDatabase(databaseUrl: string, ssl: boolean): Database {
  singleton ??= createDatabase(databaseUrl, ssl);
  return singleton;
}

export async function closeDatabase(): Promise<void> {
  if (!singleton) return;
  const database = singleton;
  singleton = null;
  await database.end({ timeout: 5 });
}
