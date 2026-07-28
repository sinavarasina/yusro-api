export type JsonValue =
  | null
  | string
  | number
  | boolean
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type Role = 'user' | 'admin';

export type Actor = {
  userId: string;
  email: string | null;
  role: Role;
};

export type ProfileAvatar = {
  id: string;
  userId: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
  etag: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type UserProfile = {
  userId: string;
  email: string | null;
  displayName: string | null;
  phone: string | null;
  school: string | null;
  role: Role;
  avatar: ProfileAvatar | null;
  disabledAt: Date | null;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  expiresAt: number | null;
  tokenType: string;
  user: {
    id: string;
    email: string | null;
  };
};

export type AuthIdentity = {
  userId: string;
  email: string | null;
};

export type Lesson = {
  code: string;
  step: number;
  materialNumber: number;
  title: string;
  subtitle: string | null;
  description: string | null;
  previousLessonCode: string | null;
  sortOrder: number;
  isPublished: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type LessonItemType = 'example' | 'practice';

export type AudioAsset = {
  id: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  sizeBytes: number;
  etag: string | null;
  isPublic: boolean;
  createdBy: string | null;
  deletedAt: Date | null;
  createdAt: Date;
};

export type LessonItem = {
  id: string;
  lessonCode: string;
  exerciseCode: string;
  itemType: LessonItemType;
  transcription: string;
  latin: string | null;
  markerPattern: string | null;
  sortOrder: number;
  isPublished: boolean;
  audioAsset: AudioAsset | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ContentEventOperation = 'upsert' | 'delete';

export type ContentEvent = {
  revision: number;
  entityType: 'lesson' | 'lesson_item';
  entityId: string;
  operation: ContentEventOperation;
  payload: Record<string, unknown>;
  changedAt: Date;
};

export type LessonProgressStatus = 'started' | 'completed';

export type LessonProgress = {
  userId: string;
  lessonCode: string;
  status: LessonProgressStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  updatedAt: Date;
};

export type DevicePlatform = 'android' | 'ios';
export type AssessmentStatus = 'pending' | 'completed' | 'expired';
export type AssessmentTrustLevel = 'client_reported' | 'device_attested' | 'server_verified';

export type ModelVersion = {
  id: string;
  version: string;
  sha256: string;
  platform: DevicePlatform;
  minimumAppVersion: string | null;
  isActive: boolean;
  releasedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type AssessmentSession = {
  id: string;
  userId: string;
  lessonItemId: string;
  modelVersionId: string;
  appVersion: string;
  status: AssessmentStatus;
  expiresAt: Date;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AssessmentResult = {
  id: string;
  sessionId: string;
  overallScore: number;
  confidence: number | null;
  processingDurationMs: number | null;
  audioSha256: string | null;
  trustLevel: AssessmentTrustLevel;
  submittedAt: Date;
};

export type AssessmentMetric = {
  resultId: string;
  code: string;
  value: number;
  unit: string | null;
};


export type AssessmentHistoryItem = {
  sessionId: string;
  lessonItemId: string;
  lessonCode: string;
  exerciseCode: string;
  referenceText: string;
  overallScore: number;
  confidence: number | null;
  modelVersion: string;
  submittedAt: Date;
  analysis: JsonObject | null;
};

export type AssessmentHistoryOverview = {
  attemptCount: number;
  averageScore: number;
  bestScore: number;
  assessedItemCount: number;
  lessonCount: number;
};

export type AssessmentHistory = {
  overview: AssessmentHistoryOverview;
  items: AssessmentHistoryItem[];
};

export type AssessmentDetail = {
  session: AssessmentSession;
  model: ModelVersion;
  result: AssessmentResult | null;
  metrics: AssessmentMetric[];
  details: JsonObject;
};
