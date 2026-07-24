import assert from 'node:assert/strict';
import test from 'node:test';
import { ScryptPasswordHasher } from '../../src/infra/auth/password-hasher.js';

test('scrypt password hashes verify only the original password', async () => {
  const hasher = new ScryptPasswordHasher();
  const encoded = await hasher.hash('correct horse battery staple');

  assert.match(encoded, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await hasher.verify('correct horse battery staple', encoded), true);
  assert.equal(await hasher.verify('wrong password', encoded), false);
});

test('malformed or unsafe scrypt parameters are rejected without throwing', async () => {
  const hasher = new ScryptPasswordHasher();

  assert.equal(await hasher.verify('password', 'not-a-valid-hash'), false);
  assert.equal(
    await hasher.verify(
      'password',
      'scrypt$1073741824$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ),
    false,
  );
});
