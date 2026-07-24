import { AssessmentService } from './application/assessment-service.js';
import { AuthService } from './application/auth-service.js';
import { ContentService } from './application/content-service.js';
import { MaintenanceService } from './application/maintenance-service.js';
import { ProfileService } from './application/profile-service.js';
import { ProgressService } from './application/progress-service.js';
import { SecurityService } from './application/security-service.js';
import { CryptoIdGenerator, SystemClock } from './application/runtime.js';
import type { AppConfig } from './config/types.js';
import { PostgresAuthProvider } from './infra/auth/postgres-auth-provider.js';
import { ScryptPasswordHasher } from './infra/auth/password-hasher.js';
import { TokenService } from './infra/auth/token-service.js';
import {
  PostgresAssessmentRepository,
  PostgresModelVersionRepository,
} from './infra/db/assessment-repository.js';
import { PostgresAudioAssetRepository } from './infra/db/audio-asset-repository.js';
import { getDatabase } from './infra/db/client.js';
import { PostgresContentRepository } from './infra/db/content-repository.js';
import { PostgresMaintenanceRepository } from './infra/db/maintenance-repository.js';
import { PostgresProfileAvatarRepository } from './infra/db/profile-avatar-repository.js';
import { PostgresProfileRepository } from './infra/db/profile-repository.js';
import { PostgresProgressRepository } from './infra/db/progress-repository.js';
import { PostgresRateLimitRepository } from './infra/db/rate-limit-repository.js';
import { HmacOpaqueTokenCodec } from './infra/security/hmac-opaque-token-codec.js';
import { S3ObjectStorage } from './infra/storage/s3-object-storage.js';

export type AppServices = {
  auth: AuthService;
  content: ContentService;
  profiles: ProfileService;
  progress: ProgressService;
  assessments: AssessmentService;
  maintenance: MaintenanceService;
  security: SecurityService;
};

export function createServices(config: AppConfig): AppServices {
  const sql = getDatabase(config.databaseUrl, config.databaseSsl);
  const clock = new SystemClock();
  const ids = new CryptoIdGenerator();
  const profiles = new PostgresProfileRepository(sql);
  const profileAvatars = new PostgresProfileAvatarRepository(sql);
  const content = new PostgresContentRepository(sql);
  const progress = new PostgresProgressRepository(sql);
  const assets = new PostgresAudioAssetRepository(sql);
  const assessments = new PostgresAssessmentRepository(sql);
  const models = new PostgresModelVersionRepository(sql);
  const maintenanceRepository = new PostgresMaintenanceRepository(sql);
  const rateLimits = new PostgresRateLimitRepository(sql);
  const tokens = new TokenService(config.auth.accessTokenSecret, {
    issuer: config.auth.issuer,
    audience: config.auth.audience,
    accessTokenTtlSeconds: config.auth.accessTokenTtlSeconds,
  });
  const authProvider = new PostgresAuthProvider(
    sql,
    new ScryptPasswordHasher(),
    tokens,
    {
      accessTokenTtlSeconds: config.auth.accessTokenTtlSeconds,
      refreshTokenTtlDays: config.auth.refreshTokenTtlDays,
    },
  );
  const storage = new S3ObjectStorage({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    accessKeyId: config.s3.accessKeyId,
    secretAccessKey: config.s3.secretAccessKey,
    forcePathStyle: config.s3.forcePathStyle,
    publicBaseUrl: config.s3.publicBaseUrl,
    uploadBaseUrl: config.s3.uploadBaseUrl,
  });

  return {
    auth: new AuthService(authProvider, profiles, clock),
    profiles: new ProfileService(profiles, profileAvatars, storage, ids, clock, {
      avatarBucket: config.s3.profileAvatarBucket,
      maxAvatarBytes: config.maxProfileAvatarBytes,
      presignedUrlTtlSeconds: config.presignedUrlTtlSeconds,
    }),
    content: new ContentService(content, assets, storage, ids, clock, {
      lessonAudioBucket: config.s3.lessonAudioBucket,
      maxLessonAudioBytes: config.maxLessonAudioBytes,
      presignedUrlTtlSeconds: config.presignedUrlTtlSeconds,
    }),
    progress: new ProgressService(progress, clock),
    assessments: new AssessmentService(
      assessments,
      models,
      content,
      new HmacOpaqueTokenCodec(config.assessmentHashSecret),
      ids,
      clock,
      {
        sessionTtlMinutes: config.assessmentSessionTtlMinutes,
        maxDetailsBytes: config.maxAssessmentDetailsBytes,
        maxMetrics: config.maxAssessmentMetrics,
      },
    ),
    maintenance: new MaintenanceService(
      maintenanceRepository,
      storage,
      clock,
      {
        contentEventRetentionDays: config.contentEventRetentionDays,
        auditLogRetentionDays: config.auditLogRetentionDays,
        completedDeletionRetentionDays: config.completedDeletionRetentionDays,
        assessmentSessionRetentionDays: config.assessmentSessionRetentionDays,
        deletionLockSeconds: config.maintenanceLockSeconds,
        orphanAudioGraceMinutes: config.orphanAudioGraceMinutes,
      },
    ),
    security: new SecurityService(rateLimits, clock, config.ipHashSecret),
  };
}
