import type { RateLimitRepository } from '../../domain/ports.js';
import type { Database } from './client.js';

export class PostgresRateLimitRepository implements RateLimitRepository {
  constructor(private readonly sql: Database) {}

  async consume(input: {
    keyHash: string;
    scope: string;
    windowStartedAt: Date;
    expiresAt: Date;
  }): Promise<number> {
    const rows = await this.sql<{ requestCount: number }[]>`
      insert into public.api_rate_limits (
        key_hash, scope, window_started_at, request_count, expires_at
      ) values (
        ${input.keyHash}, ${input.scope}, ${input.windowStartedAt}, 1, ${input.expiresAt}
      )
      on conflict (key_hash, scope, window_started_at) do update set
        request_count = public.api_rate_limits.request_count + 1,
        expires_at = greatest(public.api_rate_limits.expires_at, excluded.expires_at)
      returning request_count
    `;
    return rows[0]?.requestCount ?? 1;
  }

  async deleteExpired(before: Date): Promise<number> {
    const rows = await this.sql<{ keyHash: string }[]>`
      delete from public.api_rate_limits
      where expires_at < ${before}
      returning key_hash
    `;
    return rows.length;
  }
}
