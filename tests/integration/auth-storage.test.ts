import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { loadConfig } from '../../src/config/env.js';
import { PostgresAuthProvider } from '../../src/infra/auth/postgres-auth-provider.js';
import { ScryptPasswordHasher } from '../../src/infra/auth/password-hasher.js';
import { TokenService } from '../../src/infra/auth/token-service.js';
import { createDatabase } from '../../src/infra/db/client.js';

const enabled = process.env.RUN_INTEGRATION === 'true';

test(
  'internal authentication creates, rotates, revokes, and deletes sessions',
  { skip: !enabled },
  async () => {
    const config = loadConfig();
    const sql = createDatabase(config.databaseUrl, config.databaseSsl);
    const provider = new PostgresAuthProvider(
      sql,
      new ScryptPasswordHasher(),
      new TokenService(config.auth.accessTokenSecret, {
        issuer: config.auth.issuer,
        audience: config.auth.audience,
        accessTokenTtlSeconds: config.auth.accessTokenTtlSeconds,
      }),
      {
        accessTokenTtlSeconds: config.auth.accessTokenTtlSeconds,
        refreshTokenTtlDays: config.auth.refreshTokenTtlDays,
      },
    );
    const email = `integration-${randomUUID()}@example.test`;

    try {
      const registered = await provider.register({
        email,
        password: 'integration-password-123',
        displayName: 'Integration User',
      });
      assert.ok(registered.session);
      const identity = await provider.verifyAccessToken(registered.session.accessToken);
      assert.equal(identity.email, email);

      const refreshed = await provider.refresh(registered.session.refreshToken);
      await assert.rejects(() => provider.refresh(registered.session.refreshToken));
      await provider.logout(refreshed.accessToken);
      await assert.rejects(() => provider.verifyAccessToken(refreshed.accessToken));

      await provider.adminDeleteUser(identity.userId);
    } finally {
      await sql.end({ timeout: 5 });
    }
  },
);
