import assert from 'node:assert/strict';
import test from 'node:test';
import { ContentService } from '../../src/application/content-service.js';
import type {
  AudioAssetRepository,
  Clock,
  ContentRepository,
  IdGenerator,
  LessonItemPatch,
  LessonItemWrite,
  LessonPatch,
  LessonWrite,
  ObjectStorage,
} from '../../src/domain/ports.js';
import type { Actor, AudioAsset, Lesson, LessonItem } from '../../src/domain/models.js';

const now = new Date('2026-07-22T12:00:00.000Z');
const actor: Actor = { userId: 'admin-1', email: 'admin@example.com', role: 'admin' };

class FixedClock implements Clock {
  now() {
    return now;
  }
}

class FixedIds implements IdGenerator {
  uuid() {
    return '11111111-1111-4111-8111-111111111111';
  }
}

class FakeContent implements ContentRepository {
  item = itemFactory();

  async getLatestRevision() {
    return 4;
  }
  async getSnapshot() {
    return { lessons: [lessonFactory()], items: [this.item], revision: 4 };
  }
  async getChanges() {
    return {
      events: [],
      latestRevision: 4,
      nextRevision: 4,
      hasMore: false,
      resetRequired: false,
    };
  }
  async listLessons() {
    return [lessonFactory()];
  }
  async getLesson() {
    return lessonFactory();
  }
  async upsertLesson(input: LessonWrite) {
    return { ...lessonFactory(), ...input };
  }
  async patchLesson(_code: string, input: LessonPatch) {
    return { ...lessonFactory(), ...input };
  }
  async softDeleteLesson() {}
  async listLessonItems() {
    return [this.item];
  }
  async getLessonItem(id: string) {
    return id === this.item.id ? this.item : null;
  }
  async upsertLessonItem(_input: LessonItemWrite) {
    return this.item;
  }
  async patchLessonItem(_id: string, _input: LessonItemPatch) {
    return this.item;
  }
  async softDeleteLessonItem() {}
  async attachAudioAsset(_itemId: string, assetId: string | null) {
    this.item = { ...this.item, audioAsset: assetId ? assetFactory(assetId) : null };
    return this.item;
  }
}

class FakeAssets implements AudioAssetRepository {
  asset: AudioAsset | null = null;
  deletedIds: string[] = [];
  reservation: {
    id: string;
    lessonItemId: string;
    createdBy: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    status: 'reserved' | 'finalized' | 'expired';
    expiresAt: Date;
  } | null = null;

  constructor(private readonly content: FakeContent) {}

  async reserveLessonUpload(input: {
    id: string;
    lessonItemId: string;
    createdBy: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
  }) {
    this.reservation = { ...input, status: 'reserved' };
  }

  async getLessonUploadReservation(input: { id: string; lessonItemId: string; createdBy: string }) {
    const reservation = this.reservation;
    if (
      !reservation ||
      reservation.id !== input.id ||
      reservation.lessonItemId !== input.lessonItemId ||
      reservation.createdBy !== input.createdBy
    )
      return null;
    return reservation;
  }

  async finalizeLessonUpload(input: {
    reservationId: string;
    lessonItemId: string;
    createdBy: string;
    sizeBytes: number;
    etag: string | null;
  }) {
    const reservation = await this.getLessonUploadReservation({
      id: input.reservationId,
      lessonItemId: input.lessonItemId,
      createdBy: input.createdBy,
    });
    if (!reservation) throw new Error('missing reservation');
    const previous = this.content.item.audioAsset;
    this.asset = {
      id: reservation.id,
      bucket: reservation.bucket,
      objectKey: reservation.objectKey,
      mimeType: reservation.mimeType,
      sizeBytes: input.sizeBytes,
      etag: input.etag,
      isPublic: true,
      createdBy: input.createdBy,
      deletedAt: null,
      createdAt: now,
    };
    this.reservation = { ...reservation, status: 'finalized' };
    const item = await this.content.attachAudioAsset(input.lessonItemId, reservation.id);
    if (previous && previous.id !== reservation.id) this.deletedIds.push(previous.id);
    return item;
  }

  async getById(id: string) {
    return this.asset?.id === id ? this.asset : null;
  }
  async softDelete(id: string) {
    this.deletedIds.push(id);
    if (this.asset?.id === id) this.asset = { ...this.asset, deletedAt: now };
  }
}

class FakeStorage implements ObjectStorage {
  metadata = { sizeBytes: 2000, mimeType: 'audio/mpeg', etag: 'etag-1' };
  deleted: string[] = [];
  async createUploadUrl() {
    return {
      url: 'https://upload.invalid',
      headers: { 'content-type': 'audio/mpeg' },
      expiresAt: new Date(now.getTime() + 900_000),
    };
  }
  async createDownloadUrl() {
    return {
      url: 'https://storage.invalid/signed-audio',
      expiresAt: new Date(now.getTime() + 900_000),
    };
  }
  async headObject() {
    return this.metadata;
  }
  async deleteObject(_bucket: string, key: string) {
    this.deleted.push(key);
  }
  publicUrl(bucket: string, key: string) {
    return `https://storage.invalid/${bucket}/${key}`;
  }
}

test('snapshot explicitly marks missing audio', async () => {
  const service = serviceFactory();
  const snapshot = await service.getSnapshot();
  assert.deepEqual(snapshot.items[0]?.audio, {
    available: false,
    reason: 'AUDIO_NOT_AVAILABLE',
  });
});

test('lesson audio finalize validates S3 metadata and exposes the ticket URL', async () => {
  const { service, content } = serviceFactoryWithFakes();
  const upload = await service.createLessonAudioUpload({
    actor,
    lessonItemId: content.item.id,
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
  });
  const result = await service.finalizeLessonAudio({
    actor,
    lessonItemId: content.item.id,
    uploadId: upload.uploadId,
    objectKey: upload.objectKey,
  });

  assert.equal(result.audio.available, true);
  if (result.audio.available) {
    assert.equal(
      result.audio.url,
      '/v1/content/audio/11111111-1111-4111-8111-111111111111/download-ticket',
    );
    assert.equal(result.audio.version, 'etag-1');
  }
});

test('lesson audio with mismatched uploaded size is rejected before attachment', async () => {
  const { service, storage, content } = serviceFactoryWithFakes();
  const upload = await service.createLessonAudioUpload({
    actor,
    lessonItemId: content.item.id,
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
  });
  storage.metadata = { sizeBytes: 11_000_000, mimeType: 'audio/mpeg', etag: 'etag' };

  await assert.rejects(
    () =>
      service.finalizeLessonAudio({
        actor,
        lessonItemId: content.item.id,
        uploadId: upload.uploadId,
        objectKey: upload.objectKey,
      }),
    { message: 'The uploaded lesson audio size does not match the reservation.' },
  );
  assert.equal(content.item.audioAsset, null);
});

function serviceFactory() {
  return serviceFactoryWithFakes().service;
}

function serviceFactoryWithFakes() {
  const content = new FakeContent();
  const assets = new FakeAssets(content);
  const storage = new FakeStorage();
  const service = new ContentService(content, assets, storage, new FixedIds(), new FixedClock(), {
    lessonAudioBucket: 'lesson-audio',
    maxLessonAudioBytes: 10_000_000,
    presignedUrlTtlSeconds: 900,
  });
  return { service, content, assets, storage };
}

function lessonFactory(): Lesson {
  return {
    code: 'l001m001',
    step: 1,
    materialNumber: 1,
    title: 'Materi 1',
    subtitle: 'Langkah 1',
    description: null,
    previousLessonCode: null,
    sortOrder: 1,
    isPublished: true,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
function itemFactory(): LessonItem {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    lessonCode: 'l001m001',
    exerciseCode: 'c001',
    itemType: 'example',
    transcription: 'بَ',
    latin: null,
    markerPattern: null,
    sortOrder: 1,
    isPublished: true,
    audioAsset: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
function assetFactory(id: string): AudioAsset {
  return {
    id,
    bucket: 'lesson-audio',
    objectKey: 'lessons/l001m001/c001.mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
    etag: 'etag-1',
    isPublic: true,
    createdBy: actor.userId,
    deletedAt: null,
    createdAt: now,
  };
}

test('admin requests a short-lived direct S3 upload URL', async () => {
  const { service, content } = serviceFactoryWithFakes();
  const upload = await service.createLessonAudioUpload({
    actor,
    lessonItemId: content.item.id,
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
  });

  assert.match(upload.objectKey, /^lessons\/l001m001\/c001-/);
  assert.equal(upload.requiredHeaders['content-type'], 'audio/mpeg');
});

test('lesson audio reservation rejects oversized files before S3 signing', async () => {
  const { service, content } = serviceFactoryWithFakes();
  await assert.rejects(
    () =>
      service.createLessonAudioUpload({
        actor,
        lessonItemId: content.item.id,
        mimeType: 'audio/mpeg',
        sizeBytes: 10_000_001,
      }),
    { message: 'Lesson audio exceeds the configured size limit.' },
  );
});

test('non-MP3 lesson audio is rejected', async () => {
  const { service, content } = serviceFactoryWithFakes();
  await assert.rejects(
    () =>
      service.createLessonAudioUpload({
        actor,
        lessonItemId: content.item.id,
        mimeType: 'audio/wav',
        sizeBytes: 2000,
      }),
    { message: 'Only MP3 lesson audio is accepted.' },
  );
});

test('audio ticket validates storage metadata and returns a short-lived signed URL', async () => {
  const { service, assets } = serviceFactoryWithFakes();
  assets.asset = assetFactory('asset-1');

  const ticket = await service.createAudioDownloadTicket('asset-1');

  assert.equal(ticket.assetId, 'asset-1');
  assert.equal(ticket.downloadUrl, 'https://storage.invalid/signed-audio');
  assert.equal(ticket.etag, 'etag-1');
  assert.equal(ticket.sizeBytes, 2000);
  assert.equal(ticket.contentType, 'audio/mpeg');
  assert.equal(ticket.expiresInSeconds, 900);
});

test('audio ticket reports unavailable when the asset does not exist', async () => {
  const { service } = serviceFactoryWithFakes();

  await assert.rejects(
    () => service.createAudioDownloadTicket('missing-asset'),
    { code: 'AUDIO_NOT_AVAILABLE', status: 404 },
  );
});

test('audio ticket rejects inconsistent object metadata', async () => {
  const { service, assets, storage } = serviceFactoryWithFakes();
  assets.asset = assetFactory('asset-1');
  storage.metadata = { sizeBytes: 1999, mimeType: 'audio/mpeg', etag: 'etag-1' };

  await assert.rejects(
    () => service.createAudioDownloadTicket('asset-1'),
    { code: 'AUDIO_STORAGE_UNAVAILABLE', status: 503 },
  );
});

test('removing lesson audio detaches metadata and queues storage cleanup', async () => {
  const { service, content, assets, storage } = serviceFactoryWithFakes();
  const asset = assetFactory('asset-1');
  assets.asset = asset;
  content.item = { ...content.item, audioAsset: asset };

  const result = await service.removeLessonAudio(content.item.id);

  assert.deepEqual(result.audio, { available: false, reason: 'AUDIO_NOT_AVAILABLE' });
  assert.equal(assets.asset?.deletedAt?.toISOString(), now.toISOString());
  assert.deepEqual(storage.deleted, []);
});

test('lesson code validation prevents malformed persistent identifiers', () => {
  const { service } = serviceFactoryWithFakes();
  assert.throws(() => service.listLessonItems('not-a-code', false), {
    message: 'Lesson code must match lNNNmNNN.',
  });
});

test('content service delegates clean lesson and item mutations', async () => {
  const { service, content } = serviceFactoryWithFakes();
  const lesson = await service.upsertLesson({
    code: 'l001m001',
    step: 1,
    materialNumber: 1,
    title: 'Updated',
    subtitle: null,
    description: null,
    previousLessonCode: null,
    sortOrder: 1,
    isPublished: true,
  });
  const item = await service.upsertLessonItem({
    lessonCode: 'l001m001',
    exerciseCode: 'c001',
    itemType: 'example',
    transcription: 'بَ',
    latin: null,
    markerPattern: null,
    sortOrder: 1,
    isPublished: true,
  });
  await service.deleteLesson('l001m001', actor);
  await service.deleteLessonItem(content.item.id, actor);

  assert.equal(lesson.title, 'Updated');
  assert.equal(item.id, content.item.id);
});

test('replacing lesson audio marks the previous asset for cleanup', async () => {
  const { service, content, assets } = serviceFactoryWithFakes();
  const previous = assetFactory('previous-asset');
  content.item = { ...content.item, audioAsset: previous };

  const upload = await service.createLessonAudioUpload({
    actor,
    lessonItemId: content.item.id,
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
  });
  await service.finalizeLessonAudio({
    actor,
    lessonItemId: content.item.id,
    uploadId: upload.uploadId,
    objectKey: upload.objectKey,
  });

  assert.deepEqual(assets.deletedIds, ['previous-asset']);
});

test('finalizing the same lesson audio reservation is idempotent', async () => {
  const { service, content } = serviceFactoryWithFakes();
  const upload = await service.createLessonAudioUpload({
    actor,
    lessonItemId: content.item.id,
    mimeType: 'audio/mpeg',
    sizeBytes: 2000,
  });

  const first = await service.finalizeLessonAudio({
    actor,
    lessonItemId: content.item.id,
    uploadId: upload.uploadId,
    objectKey: upload.objectKey,
  });
  const second = await service.finalizeLessonAudio({
    actor,
    lessonItemId: content.item.id,
    uploadId: upload.uploadId,
    objectKey: upload.objectKey,
  });

  assert.deepEqual(second, first);
});
