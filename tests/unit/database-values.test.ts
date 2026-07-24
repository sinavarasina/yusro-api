import assert from 'node:assert/strict';
import test from 'node:test';
import { toSafeInteger, toSqlNullable } from '../../src/infra/db/database-values.js';
import { mapProfile } from '../../src/infra/db/row-mappers.js';

test('database bigint values are normalized to numbers', () => {
  assert.equal(toSafeInteger('51688', 'size_bytes'), 51688);
  assert.equal(toSafeInteger(114072n, 'size_bytes'), 114072);
  assert.equal(toSafeInteger(44137, 'size_bytes'), 44137);
});

test('profile avatar mapper normalizes PostgreSQL bigint strings', () => {
  const timestamp = new Date('2026-07-24T00:00:00.000Z');
  const profile = mapProfile({
    userId: '00000000-0000-4000-8000-000000000001',
    displayName: 'User',
    phone: null,
    school: null,
    role: 'user',
    disabledAt: null,
    lastSeenAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    avatarId: '00000000-0000-4000-8000-000000000099',
    avatarBucket: 'profile-avatars',
    avatarObjectKey: 'avatars/avatar.jpg',
    avatarMimeType: 'image/jpeg',
    avatarSizeBytes: '51688',
    avatarEtag: 'etag-1',
    avatarCreatedAt: timestamp,
    avatarUpdatedAt: timestamp,
  });

  assert.equal(profile.avatar?.sizeBytes, 51688);
  assert.equal(typeof profile.avatar?.sizeBytes, 'number');
});

test('unsafe database integers are rejected', () => {
  assert.throws(
    () => toSafeInteger('9007199254740992', 'revision'),
    /not a safe integer/,
  );
  assert.throws(() => toSafeInteger('invalid', 'size_bytes'), /not a safe integer/);
});

test('undefined optional values are converted to SQL null parameters', () => {
  assert.equal(toSqlNullable(undefined), null);
  assert.equal(toSqlNullable(null), null);
  assert.equal(toSqlNullable(''), '');
  assert.equal(toSqlNullable(false), false);
});
