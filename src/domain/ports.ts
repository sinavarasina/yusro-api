import type {
  Actor,
  AssessmentDetail,
  AssessmentHistoryItem,
  AssessmentMetric,
  AssessmentResult,
  AssessmentSession,
  AudioAsset,
  AuthIdentity,
  AuthSession,
  ContentEvent,
  DevicePlatform,
  JsonObject,
  Lesson,
  LessonItem,
  LessonProgress,
  LessonProgressStatus,
  ModelVersion,
  ProfileAvatar,
  Role,
  UserProfile,
} from './models.js';

export type RegisterInput = {
  email: string;
  password: string;
  displayName: string;
};

export type AdminCreateUserInput = RegisterInput & {
  role: Role;
};

export type AdminUpdateUserInput = {
  email?: string;
  password?: string;
  displayName?: string | null;
  phone?: string | null;
  school?: string | null;
  role?: Role;
  disabled?: boolean;
};

export type SelfProfileUpdateInput = {
  displayName?: string;
  phone?: string | null;
  school?: string | null;
};

export interface AuthProvider {
  register(input: RegisterInput): Promise<{ identity: AuthIdentity; session: AuthSession | null }>;
  login(email: string, password: string): Promise<AuthSession>;
  refresh(refreshToken: string): Promise<AuthSession>;
  logout(accessToken: string): Promise<void>;
  verifyAccessToken(accessToken: string): Promise<AuthIdentity>;
  adminCreateUser(input: AdminCreateUserInput): Promise<AuthIdentity>;
  adminUpdateUser(userId: string, input: AdminUpdateUserInput): Promise<AuthIdentity>;
  adminDeleteUser(userId: string): Promise<void>;
  adminListUsers(
    page: number,
    perPage: number,
  ): Promise<{
    users: AuthIdentity[];
    total: number;
  }>;
}

export interface ProfileRepository {
  ensureProfile(input: {
    userId: string;
    displayName: string | null;
    role?: Role;
  }): Promise<UserProfile>;
  getByUserId(userId: string): Promise<UserProfile | null>;
  getByUserIds(userIds: readonly string[]): Promise<UserProfile[]>;
  update(userId: string, input: AdminUpdateUserInput): Promise<UserProfile>;
  updateSelf(userId: string, input: SelfProfileUpdateInput): Promise<UserProfile>;
  touchLastSeen(userId: string, now: Date): Promise<Date>;
}

export type LessonWrite = Omit<Lesson, 'deletedAt' | 'createdAt' | 'updatedAt'>;
export type LessonPatch = Partial<LessonWrite>;

export type LessonItemWrite = Omit<
  LessonItem,
  'id' | 'audioAsset' | 'deletedAt' | 'createdAt' | 'updatedAt'
> & {
  id?: string;
  audioAssetId?: string | null;
};

export type LessonItemPatch = Partial<Omit<LessonItemWrite, 'id' | 'lessonCode'>>;

export interface ContentRepository {
  getLatestRevision(): Promise<number>;
  getSnapshot(): Promise<{ lessons: Lesson[]; items: LessonItem[]; revision: number }>;
  getChanges(
    afterRevision: number,
    limit: number,
  ): Promise<{
    events: ContentEvent[];
    latestRevision: number;
    nextRevision: number;
    hasMore: boolean;
    resetRequired: boolean;
  }>;
  listLessons(includeDeleted: boolean): Promise<Lesson[]>;
  getLesson(code: string): Promise<Lesson | null>;
  upsertLesson(input: LessonWrite): Promise<Lesson>;
  patchLesson(code: string, input: LessonPatch): Promise<Lesson>;
  softDeleteLesson(code: string, actor: Actor): Promise<void>;
  listLessonItems(lessonCode: string, includeDeleted: boolean): Promise<LessonItem[]>;
  getLessonItem(id: string): Promise<LessonItem | null>;
  upsertLessonItem(input: LessonItemWrite): Promise<LessonItem>;
  patchLessonItem(id: string, input: LessonItemPatch): Promise<LessonItem>;
  softDeleteLessonItem(id: string, actor: Actor): Promise<void>;
  attachAudioAsset(itemId: string, assetId: string | null): Promise<LessonItem>;
}

export interface ProgressRepository {
  listForUser(userId: string): Promise<LessonProgress[]>;
  upsert(input: {
    userId: string;
    lessonCode: string;
    status: LessonProgressStatus;
    now: Date;
  }): Promise<LessonProgress>;
}

export type ProfileAvatarUploadReservation = {
  id: string;
  userId: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  expectedSizeBytes: number;
  status: 'reserved' | 'finalized' | 'expired';
  expiresAt: Date;
};

export interface ProfileAvatarRepository {
  reserveUpload(input: {
    id: string;
    userId: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;
  getReservation(input: {
    id: string;
    userId: string;
  }): Promise<ProfileAvatarUploadReservation | null>;
  finalizeUpload(input: {
    reservationId: string;
    userId: string;
    sizeBytes: number;
    etag: string | null;
    now: Date;
  }): Promise<ProfileAvatar>;
  removeForUser(userId: string, now: Date): Promise<void>;
}

export type LessonAudioUploadReservation = {
  id: string;
  lessonItemId: string;
  createdBy: string | null;
  bucket: string;
  objectKey: string;
  mimeType: string;
  expectedSizeBytes: number;
  status: 'reserved' | 'finalized' | 'expired';
  expiresAt: Date;
};

export interface AudioAssetRepository {
  reserveLessonUpload(input: {
    id: string;
    lessonItemId: string;
    createdBy: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;
  getLessonUploadReservation(input: {
    id: string;
    lessonItemId: string;
    createdBy: string;
  }): Promise<LessonAudioUploadReservation | null>;
  finalizeLessonUpload(input: {
    reservationId: string;
    lessonItemId: string;
    createdBy: string;
    sizeBytes: number;
    etag: string | null;
    now: Date;
  }): Promise<LessonItem>;
  getById(id: string): Promise<AudioAsset | null>;
  softDelete(id: string): Promise<void>;
}

export type PresignedUpload = {
  url: string;
  headers: Record<string, string>;
  expiresAt: Date;
};

export type PresignedDownload = {
  url: string;
  expiresAt: Date;
};

export type ObjectMetadata = {
  sizeBytes: number;
  mimeType: string | null;
  etag: string | null;
};

export interface ObjectStorage {
  createUploadUrl(input: {
    bucket: string;
    objectKey: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<PresignedUpload>;
  createDownloadUrl(input: {
    bucket: string;
    objectKey: string;
    expiresInSeconds: number;
  }): Promise<PresignedDownload>;
  headObject(bucket: string, objectKey: string): Promise<ObjectMetadata>;
  deleteObject(bucket: string, objectKey: string): Promise<void>;
  publicUrl(bucket: string, objectKey: string): string;
}

export type ModelVersionWrite = {
  id: string;
  version: string;
  sha256: string;
  platform: DevicePlatform;
  minimumAppVersion: string | null;
  isActive: boolean;
  releasedAt: Date;
};

export type ModelVersionPatch = Partial<Omit<ModelVersionWrite, 'id' | 'version' | 'platform'>>;

export interface ModelVersionRepository {
  findActive(input: {
    version: string;
    sha256: string;
    platform: DevicePlatform;
  }): Promise<ModelVersion | null>;
  list(includeInactive: boolean): Promise<ModelVersion[]>;
  create(input: ModelVersionWrite): Promise<ModelVersion>;
  patch(id: string, input: ModelVersionPatch): Promise<ModelVersion>;
}

export type AssessmentMetricInput = Omit<AssessmentMetric, 'resultId'>;

export type CompleteAssessmentOutcome =
  | { kind: 'completed' | 'replayed' }
  | { kind: 'not_found' | 'expired' | 'invalid_nonce' | 'idempotency_conflict' };

export interface AssessmentRepository {
  createSession(input: {
    id: string;
    userId: string;
    lessonItemId: string;
    modelVersionId: string;
    appVersion: string;
    nonceHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<AssessmentSession>;
  complete(input: {
    sessionId: string;
    userId: string;
    nonceHash: string;
    idempotencyKeyHash: string;
    result: AssessmentResult;
    metrics: AssessmentMetricInput[];
    details: JsonObject;
    now: Date;
  }): Promise<CompleteAssessmentOutcome>;
  getForUser(sessionId: string, userId: string): Promise<AssessmentDetail | null>;
  listCompletedForUser(userId: string, limit: number): Promise<AssessmentHistoryItem[]>;
}

export interface OpaqueTokenCodec {
  issue(): { value: string; digest: string };
  digest(value: string): string;
}

export type StorageDeletion = {
  id: number;
  bucket: string;
  objectKey: string;
};

export interface MaintenanceRepository {
  expireAssessmentSessions(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number>;
  expireLessonAudioUploads(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number>;
  expireProfileAvatarUploads(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number>;
  queueOrphanedAudioAssets(input: { olderThan: Date; now: Date; limit: number }): Promise<number>;
  claimStorageDeletions(input: {
    workerId: string;
    now: Date;
    lockUntil: Date;
    limit: number;
  }): Promise<StorageDeletion[]>;
  completeStorageDeletion(input: { id: number; now: Date }): Promise<void>;
  failStorageDeletion(input: {
    id: number;
    now: Date;
    error: string;
    retryAfter: Date;
  }): Promise<void>;
  purgeExpiredRows(input: {
    now: Date;
    contentEventsBefore: Date;
    auditLogsBefore: Date;
    completedDeletionsBefore: Date;
    expiredAssessmentsBefore: Date;
  }): Promise<Record<string, number>>;
}

export interface RateLimitRepository {
  consume(input: {
    keyHash: string;
    scope: string;
    windowStartedAt: Date;
    expiresAt: Date;
  }): Promise<number>;
  deleteExpired(before: Date): Promise<number>;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  uuid(): string;
}
