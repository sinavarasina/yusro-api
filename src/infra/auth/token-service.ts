import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { unauthenticated } from '../../domain/errors.js';
import type { AuthIdentity } from '../../domain/models.js';

export type AccessTokenClaims = AuthIdentity & { sessionId: string };

export class TokenService {
  private readonly secret: Uint8Array;

  constructor(
    secret: string,
    private readonly options: {
      issuer: string;
      audience: string;
      accessTokenTtlSeconds: number;
    },
  ) {
    this.secret = new TextEncoder().encode(secret);
  }

  async issueAccessToken(input: AccessTokenClaims): Promise<string> {
    return new SignJWT({ email: input.email, sid: input.sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(input.userId)
      .setIssuer(this.options.issuer)
      .setAudience(this.options.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.options.accessTokenTtlSeconds}s`)
      .sign(this.secret);
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.secret, {
        algorithms: ['HS256'],
        issuer: this.options.issuer,
        audience: this.options.audience,
      });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
        throw new Error('Missing required token claims.');
      }
      return {
        userId: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : null,
        sessionId: payload.sid,
      };
    } catch (error) {
      throw unauthenticated('The access token is invalid or expired.', error);
    }
  }

  createRefreshSecret(): string {
    return randomBytes(32).toString('base64url');
  }

  hashRefreshSecret(secret: string): string {
    return createHash('sha256').update(secret).digest('base64url');
  }
}
