import assert from 'node:assert/strict';
import test from 'node:test';
import { MaintenanceService } from '../../src/application/maintenance-service.js';
import type {
  Clock,
  MaintenanceRepository,
  ObjectStorage,
  StorageDeletion,
} from '../../src/domain/ports.js';

const now = new Date('2026-07-22T12:00:00.000Z');

class FixedClock implements Clock {
  now() {
    return now;
  }
}

class FakeRepository implements MaintenanceRepository {
  deletions: StorageDeletion[] = [
    { id: 1, bucket: 'lesson-audio', objectKey: 'ok.mp3' },
    { id: 2, bucket: 'lesson-audio', objectKey: 'fail.mp3' },
  ];
  completed: number[] = [];
  failed: number[] = [];
  expiresBefore: Date | null = null;

  async expireAssessmentSessions(input: { expiresBefore: Date }) {
    this.expiresBefore = input.expiresBefore;
    return 2;
  }
  async expireLessonAudioUploads() {
    return 3;
  }
  async expireProfileAvatarUploads() {
    return 2;
  }
  async queueOrphanedAudioAssets() {
    return 1;
  }
  async claimStorageDeletions() {
    return this.deletions;
  }
  async completeStorageDeletion(input: { id: number }) {
    this.completed.push(input.id);
  }
  async failStorageDeletion(input: { id: number }) {
    this.failed.push(input.id);
  }
  async purgeExpiredRows() {
    return { sessions: 3, expiredAssessments: 4 };
  }
}

class FakeStorage implements ObjectStorage {
  async createUploadUrl(): Promise<never> {
    throw new Error('unused');
  }
  async createDownloadUrl(): Promise<never> {
    throw new Error('unused');
  }
  async headObject(): Promise<never> {
    throw new Error('unused');
  }
  async deleteObject(_bucket: string, objectKey: string) {
    if (objectKey === 'fail.mp3') throw new Error('temporary storage failure');
  }
  publicUrl() {
    return '';
  }
}

test('maintenance expires abandoned assessment sessions and cleans dangling audio', async () => {
  const repository = new FakeRepository();
  const service = new MaintenanceService(repository, new FakeStorage(), new FixedClock(), {
    contentEventRetentionDays: 90,
    auditLogRetentionDays: 365,
    completedDeletionRetentionDays: 30,
    assessmentSessionRetentionDays: 7,
    deletionLockSeconds: 300,
    orphanAudioGraceMinutes: 60,
  });

  const result = await service.run('test-maintenance');

  assert.equal(result.expiredAssessmentSessions, 2);
  assert.equal(result.expiredLessonAudioUploads, 3);
  assert.equal(result.expiredProfileAvatarUploads, 2);
  assert.equal(result.orphanedAudioAssets, 1);
  assert.equal(repository.expiresBefore?.toISOString(), now.toISOString());
  assert.deepEqual(result.storage, { claimed: 2, deleted: 1, failed: 1 });
  assert.deepEqual(repository.completed, [1]);
  assert.deepEqual(repository.failed, [2]);
  assert.equal(result.purged.expiredAssessments, 4);
});
