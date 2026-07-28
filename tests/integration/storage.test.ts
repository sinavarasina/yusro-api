import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { loadConfig } from '../../src/config/env.js';
import { S3ObjectStorage } from '../../src/infra/storage/s3-object-storage.js';

const enabled = process.env.RUN_INTEGRATION === 'true';

test('S3 adapter signs, verifies, and deletes a lesson audio object', {
  skip: !enabled,
}, async () => {
  const config = loadConfig();
  const storage = new S3ObjectStorage({
    endpoint: config.s3.endpoint,
    publicBaseUrl: config.s3.publicBaseUrl,
    clientBaseUrl: config.s3.clientBaseUrl,
    region: config.s3.region,
    accessKeyId: config.s3.accessKeyId,
    secretAccessKey: config.s3.secretAccessKey,
    forcePathStyle: config.s3.forcePathStyle,
  });
  const body = new TextEncoder().encode('integration-audio');
  const objectKey = `integration/${randomUUID()}.mp3`;

  const upload = await storage.createUploadUrl({
    bucket: config.s3.lessonAudioBucket,
    objectKey,
    mimeType: 'audio/mpeg',
    sizeBytes: body.byteLength,
    expiresInSeconds: 60,
  });

  try {
    const response = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body,
    });
    assert.equal(response.ok, true, await response.text());

    const metadata = await storage.headObject(config.s3.lessonAudioBucket, objectKey);
    assert.equal(metadata.sizeBytes, body.byteLength);
    assert.equal(metadata.mimeType, 'audio/mpeg');

    const download = await storage.createDownloadUrl({
      bucket: config.s3.lessonAudioBucket,
      objectKey,
      expiresInSeconds: 60,
    });
    const downloaded = await fetch(download.url);
    assert.equal(downloaded.ok, true, await downloaded.text());
    assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), body);
  } finally {
    await storage.deleteObject(config.s3.lessonAudioBucket, objectKey);
  }
});
