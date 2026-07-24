import { createHmac } from 'node:crypto';
import { rateLimited } from '../domain/errors.js';
import type { Clock, RateLimitRepository } from '../domain/ports.js';

export class SecurityService {
  constructor(
    private readonly rateLimits: RateLimitRepository,
    private readonly clock: Clock,
    private readonly hashSecret: string,
  ) {}

  async enforceRateLimit(input: {
    scope: string;
    subject: string;
    limit: number;
    windowSeconds: number;
  }): Promise<void> {
    const now = this.clock.now();
    const windowMilliseconds = input.windowSeconds * 1_000;
    const windowStartedAt = new Date(
      Math.floor(now.getTime() / windowMilliseconds) * windowMilliseconds,
    );
    const expiresAt = new Date(windowStartedAt.getTime() + windowMilliseconds * 2);
    const keyHash = createHmac('sha256', this.hashSecret)
      .update(`${input.scope}:${input.subject}`)
      .digest('hex');

    const count = await this.rateLimits.consume({
      keyHash,
      scope: input.scope,
      windowStartedAt,
      expiresAt,
    });

    if (count > input.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((windowStartedAt.getTime() + windowMilliseconds - now.getTime()) / 1_000),
      );
      throw rateLimited(retryAfterSeconds);
    }
  }

  deleteExpiredRateLimits(): Promise<number> {
    return this.rateLimits.deleteExpired(this.clock.now());
  }
}
