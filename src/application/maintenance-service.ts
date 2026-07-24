import type { Clock, MaintenanceRepository, ObjectStorage } from '../domain/ports.js';

export class MaintenanceService {
  constructor(
    private readonly repository: MaintenanceRepository,
    private readonly storage: ObjectStorage,
    private readonly clock: Clock,
    private readonly options: {
      contentEventRetentionDays: number;
      auditLogRetentionDays: number;
      completedDeletionRetentionDays: number;
      assessmentSessionRetentionDays: number;
      deletionLockSeconds: number;
      orphanAudioGraceMinutes: number;
    },
  ) {}

  async run(
    workerId = 'maintenance',
    limit = 100,
  ): Promise<{
    expiredAssessmentSessions: number;
    expiredLessonAudioUploads: number;
    expiredProfileAvatarUploads: number;
    orphanedAudioAssets: number;
    storage: { claimed: number; deleted: number; failed: number };
    purged: Record<string, number>;
  }> {
    const now = this.clock.now();
    const expiredAssessmentSessions = await this.repository.expireAssessmentSessions({
      expiresBefore: now,
      now,
      limit,
    });
    const expiredLessonAudioUploads = await this.repository.expireLessonAudioUploads({
      expiresBefore: now,
      now,
      limit,
    });
    const expiredProfileAvatarUploads = await this.repository.expireProfileAvatarUploads({
      expiresBefore: now,
      now,
      limit,
    });
    const orphanedAudioAssets = await this.repository.queueOrphanedAudioAssets({
      olderThan: new Date(now.getTime() - this.options.orphanAudioGraceMinutes * 60_000),
      now,
      limit,
    });
    const claimed = await this.repository.claimStorageDeletions({
      workerId,
      now,
      lockUntil: new Date(now.getTime() + this.options.deletionLockSeconds * 1000),
      limit,
    });

    let deleted = 0;
    let failed = 0;
    for (const item of claimed) {
      try {
        await this.storage.deleteObject(item.bucket, item.objectKey);
        await this.repository.completeStorageDeletion({ id: item.id, now: this.clock.now() });
        deleted += 1;
      } catch (error) {
        failed += 1;
        const failedAt = this.clock.now();
        await this.repository.failStorageDeletion({
          id: item.id,
          now: failedAt,
          error: error instanceof Error ? error.message : 'Unknown storage deletion error',
          retryAfter: new Date(failedAt.getTime() + 15 * 60_000),
        });
      }
    }

    const purged = await this.repository.purgeExpiredRows({
      now,
      contentEventsBefore: daysAgo(now, this.options.contentEventRetentionDays),
      auditLogsBefore: daysAgo(now, this.options.auditLogRetentionDays),
      completedDeletionsBefore: daysAgo(now, this.options.completedDeletionRetentionDays),
      expiredAssessmentsBefore: daysAgo(now, this.options.assessmentSessionRetentionDays),
    });
    return {
      expiredAssessmentSessions,
      expiredLessonAudioUploads,
      expiredProfileAvatarUploads,
      orphanedAudioAssets,
      storage: { claimed: claimed.length, deleted, failed },
      purged,
    };
  }
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}
