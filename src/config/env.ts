import { z } from 'zod';
import type { AppConfig } from './types.js';

const booleanFromString = z
  .enum(['true', 'false'])
  .transform((value: 'true' | 'false') => value === 'true');

const positiveInteger = z.coerce.number().int().positive();

const concreteUrl = z
  .url()
  .refine((value: string) => !/\$\{[^}]+\}/.test(value), { message: 'Invalid URL' });

const databaseEnvironmentSchema = z.object({
  DATABASE_URL: z.string().min(20),
  DATABASE_SSL: booleanFromString.default(true),
});

const storageWriterEnvironmentSchema = databaseEnvironmentSchema.extend({
  S3_ENDPOINT: concreteUrl,
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(3),
  S3_SECRET_ACCESS_KEY: z.string().min(8),
  S3_FORCE_PATH_STYLE: booleanFromString.default(true),
  LESSON_AUDIO_BUCKET: z.string().min(3).default('lesson-audio'),
  PROFILE_AVATAR_BUCKET: z.string().min(3).default('profile-avatars'),
});

const schema = storageWriterEnvironmentSchema.extend({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  APP_ORIGIN: concreteUrl.default('http://localhost:8787'),
  CORS_ORIGINS: z.string().default(''),
  ACCESS_TOKEN_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: positiveInteger.max(86_400).default(900),
  REFRESH_TOKEN_TTL_DAYS: positiveInteger.max(365).default(30),
  TOKEN_ISSUER: z.string().min(3).default('yusro-api'),
  TOKEN_AUDIENCE: z.string().min(3).default('yusro-app'),
  S3_PUBLIC_BASE_URL: concreteUrl,
  S3_UPLOAD_BASE_URL: concreteUrl.optional(),
  CRON_SECRET: z.string().min(32),
  IP_HASH_SECRET: z.string().min(32),
  ASSESSMENT_HASH_SECRET: z.string().min(32),
  MAX_JSON_BODY_BYTES: positiveInteger.default(1_048_576),
  MAX_LESSON_AUDIO_BYTES: positiveInteger.default(10_485_760),
  MAX_PROFILE_AVATAR_BYTES: positiveInteger.default(2_097_152),
  MAX_ASSESSMENT_DETAILS_BYTES: positiveInteger.max(524_288).default(524_288),
  MAX_ASSESSMENT_METRICS: positiveInteger.max(200).default(50),
  PRESIGNED_URL_TTL_SECONDS: positiveInteger.max(3600).default(900),
  ASSESSMENT_SESSION_TTL_MINUTES: positiveInteger.max(1440).default(15),
  ASSESSMENT_SESSION_RETENTION_DAYS: positiveInteger.max(365).default(7),
  MAINTENANCE_LOCK_SECONDS: positiveInteger.max(3600).default(300),
  CONTENT_EVENT_RETENTION_DAYS: positiveInteger.default(90),
  AUDIT_LOG_RETENTION_DAYS: positiveInteger.default(365),
  COMPLETED_DELETION_RETENTION_DAYS: positiveInteger.default(30),
  ORPHAN_AUDIO_GRACE_MINUTES: positiveInteger.max(1440).default(60),
});

type DatabaseConfig = Pick<AppConfig, 'databaseUrl' | 'databaseSsl'>;

type SeedConfig = DatabaseConfig & {
  s3: Omit<AppConfig['s3'], 'publicBaseUrl' | 'uploadBaseUrl'>;
};

function parseEnvironment<T extends z.ZodType>(
  environmentSchema: T,
  env: NodeJS.ProcessEnv,
): z.output<T> {
  const parsed = environmentSchema.safeParse(env);
  if (parsed.success) return parsed.data;

  const issues = parsed.error.issues
    .map(
      (issue: { path: PropertyKey[]; message: string }) =>
        `${issue.path.join('.')}: ${issue.message}`,
    )
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const value = parseEnvironment(databaseEnvironmentSchema, env);
  return {
    databaseUrl: value.DATABASE_URL,
    databaseSsl: value.DATABASE_SSL,
  };
}

export function loadSeedConfig(env: NodeJS.ProcessEnv = process.env): SeedConfig {
  const value = parseEnvironment(storageWriterEnvironmentSchema, env);
  return {
    databaseUrl: value.DATABASE_URL,
    databaseSsl: value.DATABASE_SSL,
    s3: {
      endpoint: value.S3_ENDPOINT.replace(/\/$/, ''),
      region: value.S3_REGION,
      accessKeyId: value.S3_ACCESS_KEY_ID,
      secretAccessKey: value.S3_SECRET_ACCESS_KEY,
      forcePathStyle: value.S3_FORCE_PATH_STYLE,
      lessonAudioBucket: value.LESSON_AUDIO_BUCKET,
      profileAvatarBucket: value.PROFILE_AVATAR_BUCKET,
    },
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const value = parseEnvironment(schema, env);
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    appOrigin: value.APP_ORIGIN,
    corsOrigins: value.CORS_ORIGINS.split(',')
      .map((origin: string) => origin.trim())
      .filter(Boolean),
    databaseUrl: value.DATABASE_URL,
    databaseSsl: value.DATABASE_SSL,
    auth: {
      accessTokenSecret: value.ACCESS_TOKEN_SECRET,
      accessTokenTtlSeconds: value.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: value.REFRESH_TOKEN_TTL_DAYS,
      issuer: value.TOKEN_ISSUER,
      audience: value.TOKEN_AUDIENCE,
    },
    s3: {
      endpoint: value.S3_ENDPOINT.replace(/\/$/, ''),
      publicBaseUrl: value.S3_PUBLIC_BASE_URL.replace(/\/$/, ''),
      uploadBaseUrl: (value.S3_UPLOAD_BASE_URL ?? value.S3_ENDPOINT).replace(/\/$/, ''),
      region: value.S3_REGION,
      accessKeyId: value.S3_ACCESS_KEY_ID,
      secretAccessKey: value.S3_SECRET_ACCESS_KEY,
      forcePathStyle: value.S3_FORCE_PATH_STYLE,
      lessonAudioBucket: value.LESSON_AUDIO_BUCKET,
      profileAvatarBucket: value.PROFILE_AVATAR_BUCKET,
    },
    cronSecret: value.CRON_SECRET,
    ipHashSecret: value.IP_HASH_SECRET,
    assessmentHashSecret: value.ASSESSMENT_HASH_SECRET,
    maxJsonBodyBytes: value.MAX_JSON_BODY_BYTES,
    maxLessonAudioBytes: value.MAX_LESSON_AUDIO_BYTES,
    maxProfileAvatarBytes: value.MAX_PROFILE_AVATAR_BYTES,
    maxAssessmentDetailsBytes: value.MAX_ASSESSMENT_DETAILS_BYTES,
    maxAssessmentMetrics: value.MAX_ASSESSMENT_METRICS,
    presignedUrlTtlSeconds: value.PRESIGNED_URL_TTL_SECONDS,
    assessmentSessionTtlMinutes: value.ASSESSMENT_SESSION_TTL_MINUTES,
    assessmentSessionRetentionDays: value.ASSESSMENT_SESSION_RETENTION_DAYS,
    maintenanceLockSeconds: value.MAINTENANCE_LOCK_SECONDS,
    contentEventRetentionDays: value.CONTENT_EVENT_RETENTION_DAYS,
    auditLogRetentionDays: value.AUDIT_LOG_RETENTION_DAYS,
    completedDeletionRetentionDays: value.COMPLETED_DELETION_RETENTION_DAYS,
    orphanAudioGraceMinutes: value.ORPHAN_AUDIO_GRACE_MINUTES,
  };
}
