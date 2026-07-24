import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
const COST = 2 ** 15;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
const MAX_MEMORY = 64 * 1024 * 1024;

type ScryptParameters = {
  N: number;
  r: number;
  p: number;
  maxmem: number;
};

export class ScryptPasswordHasher {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const derived = await deriveKey(password, salt, KEY_LENGTH, {
      N: COST,
      r: BLOCK_SIZE,
      p: PARALLELIZATION,
      maxmem: MAX_MEMORY,
    });
    return [
      'scrypt',
      String(COST),
      String(BLOCK_SIZE),
      String(PARALLELIZATION),
      salt.toString('base64url'),
      derived.toString('base64url'),
    ].join('$');
  }

  async verify(password: string, encoded: string): Promise<boolean> {
    const [algorithm, costText, blockText, parallelText, saltText, hashText] = encoded.split('$');
    if (
      algorithm !== 'scrypt' ||
      !costText ||
      !blockText ||
      !parallelText ||
      !saltText ||
      !hashText
    ) {
      return false;
    }

    const cost = Number(costText);
    const blockSize = Number(blockText);
    const parallelization = Number(parallelText);
    if (!isSafeScryptConfiguration(cost, blockSize, parallelization)) {
      return false;
    }

    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(hashText, 'base64url');
    if (expected.length !== KEY_LENGTH || salt.length < 16) return false;

    try {
      const actual = await deriveKey(password, salt, expected.length, {
        N: cost,
        r: blockSize,
        p: parallelization,
        maxmem: MAX_MEMORY,
      });
      return timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }
}

function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptParameters,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

function isSafeScryptConfiguration(
  cost: number,
  blockSize: number,
  parallelization: number,
): boolean {
  return (
    Number.isSafeInteger(cost) &&
    cost >= 2 ** 14 &&
    cost <= 2 ** 18 &&
    (cost & (cost - 1)) === 0 &&
    Number.isSafeInteger(blockSize) &&
    blockSize >= 1 &&
    blockSize <= 32 &&
    Number.isSafeInteger(parallelization) &&
    parallelization >= 1 &&
    parallelization <= 8
  );
}
