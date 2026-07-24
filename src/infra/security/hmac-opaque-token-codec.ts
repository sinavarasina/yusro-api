import { createHmac, randomBytes } from 'node:crypto';
import type { OpaqueTokenCodec } from '../../domain/ports.js';

export class HmacOpaqueTokenCodec implements OpaqueTokenCodec {
  constructor(private readonly secret: string) {}

  issue(): { value: string; digest: string } {
    const value = randomBytes(32).toString('base64url');
    return { value, digest: this.digest(value) };
  }

  digest(value: string): string {
    return createHmac('sha256', this.secret).update(value, 'utf8').digest('hex');
  }
}
