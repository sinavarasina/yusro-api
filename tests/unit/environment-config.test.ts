import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig, loadDatabaseConfig, loadSeedConfig } from '../../src/config/env.js';

const databaseEnvironment = {
  DATABASE_URL: 'postgres://yusro:password@postgres:5432/yusro',
  DATABASE_SSL: 'false',
};

const runtimeEnvironment = {
  ...databaseEnvironment,
  NODE_ENV: 'development',
  APP_ORIGIN: 'http://10.199.184.25:8787',
  S3_ENDPOINT: 'http://rustfs:9000',
  S3_PUBLIC_BASE_URL: 'http://10.199.184.25:9000',
  S3_CLIENT_BASE_URL: 'http://10.199.184.25:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'rustfs-user',
  S3_SECRET_ACCESS_KEY: 'rustfs-password',
  S3_FORCE_PATH_STYLE: 'true',
  ACCESS_TOKEN_SECRET: '12345678901234567890123456789012',
  CRON_SECRET: '12345678901234567890123456789012',
  IP_HASH_SECRET: '12345678901234567890123456789012',
  ASSESSMENT_HASH_SECRET: '12345678901234567890123456789012',
};

test('database commands validate only database configuration', () => {
  const config = loadDatabaseConfig({
    ...databaseEnvironment,
    APP_ORIGIN: `http://\${LAN_IP}:8787`,
    S3_PUBLIC_BASE_URL: `http://\${LAN_IP}:9000`,
  });

  assert.equal(config.databaseUrl, databaseEnvironment.DATABASE_URL);
  assert.equal(config.databaseSsl, false);
});

test('the seeder validates database and S3 writer configuration only', () => {
  const config = loadSeedConfig({
    ...databaseEnvironment,
    S3_ENDPOINT: 'http://rustfs:9000/',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'rustfs-user',
    S3_SECRET_ACCESS_KEY: 'rustfs-password',
    S3_FORCE_PATH_STYLE: 'true',
    LESSON_AUDIO_BUCKET: 'lesson-audio',
    S3_PUBLIC_BASE_URL: 'not-used-by-the-seeder',
  });

  assert.equal(config.s3.endpoint, 'http://rustfs:9000');
  assert.equal(config.s3.lessonAudioBucket, 'lesson-audio');
});

test('the running API still rejects malformed public URLs', () => {
  assert.throws(
    () =>
      loadConfig({
        ...runtimeEnvironment,
        APP_ORIGIN: `http://\${LAN_IP}:8787`,
      }),
    /APP_ORIGIN: Invalid URL/,
  );
});

test('the running API can expose a separate client upload endpoint', () => {
  const config = loadConfig(runtimeEnvironment);

  assert.equal(config.s3.endpoint, 'http://rustfs:9000');
  assert.equal(config.s3.clientBaseUrl, 'http://10.199.184.25:9000');
});
