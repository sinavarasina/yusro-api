import assert from 'node:assert/strict';
import test from 'node:test';
import { SecurityService } from '../../src/application/security-service.js';
import type { Clock, RateLimitRepository } from '../../src/domain/ports.js';

const now = new Date('2026-07-22T12:34:56.000Z');

class FixedClock implements Clock {
  now() {
    return now;
  }
}

class FakeRateLimits implements RateLimitRepository {
  count = 0;
  keys: string[] = [];

  async consume(input: { keyHash: string }): Promise<number> {
    this.keys.push(input.keyHash);
    this.count += 1;
    return this.count;
  }

  async deleteExpired(): Promise<number> {
    return 3;
  }
}

test('rate-limit identifiers are irreversibly HMAC-hashed before persistence', async () => {
  const repository = new FakeRateLimits();
  const service = new SecurityService(repository, new FixedClock(), 'a'.repeat(32));

  await service.enforceRateLimit({
    scope: 'auth-login',
    subject: '203.0.113.1:user@example.com',
    limit: 3,
    windowSeconds: 900,
  });

  assert.equal(repository.keys[0]?.length, 64);
  assert.doesNotMatch(repository.keys[0] ?? '', /user@example\.com/);
});

test('rate limit returns a deterministic retry window after the threshold', async () => {
  const repository = new FakeRateLimits();
  repository.count = 2;
  const service = new SecurityService(repository, new FixedClock(), 'b'.repeat(32));

  await assert.rejects(
    () =>
      service.enforceRateLimit({
        scope: 'auth-login',
        subject: 'same-subject',
        limit: 2,
        windowSeconds: 900,
      }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'RATE_LIMITED');
      const details = (error as { details?: { retryAfterSeconds?: unknown } }).details;
      assert.equal(typeof details?.retryAfterSeconds, 'number');
      return true;
    },
  );
});

test('maintenance removes expired rate-limit rows', async () => {
  const service = new SecurityService(new FakeRateLimits(), new FixedClock(), 'c'.repeat(32));
  assert.equal(await service.deleteExpiredRateLimits(), 3);
});
