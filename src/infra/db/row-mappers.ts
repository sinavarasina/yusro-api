import type {
  AudioAsset,
  ContentEvent,
  Lesson,
  LessonItem,
  LessonProgress,
  ProfileAvatar,
  Role,
  UserProfile,
} from '../../domain/models.js';
import { type DatabaseInteger, toSafeInteger } from './database-values.js';

export type ProfileRow = {
  userId: string;
  displayName: string | null;
  phone: string | null;
  school: string | null;
  role: Role;
  disabledAt: Date | null;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  avatarId: string | null;
  avatarBucket: string | null;
  avatarObjectKey: string | null;
  avatarMimeType: string | null;
  avatarSizeBytes: DatabaseInteger | null;
  avatarEtag: string | null;
  avatarCreatedAt: Date | null;
  avatarUpdatedAt: Date | null;
};

export const mapProfile = (row: ProfileRow, email: string | null = null): UserProfile => {
  const {
    avatarId,
    avatarBucket,
    avatarObjectKey,
    avatarMimeType,
    avatarSizeBytes,
    avatarEtag,
    avatarCreatedAt,
    avatarUpdatedAt,
    ...profile
  } = row;

  const avatar: ProfileAvatar | null =
    avatarId &&
    avatarBucket &&
    avatarObjectKey &&
    avatarMimeType &&
    avatarSizeBytes !== null &&
    avatarCreatedAt &&
    avatarUpdatedAt
      ? {
          id: avatarId,
          userId: row.userId,
          bucket: avatarBucket,
          objectKey: avatarObjectKey,
          mimeType: avatarMimeType,
          sizeBytes: toSafeInteger(avatarSizeBytes, 'profile_avatars.size_bytes'),
          etag: avatarEtag,
          createdAt: avatarCreatedAt,
          updatedAt: avatarUpdatedAt,
        }
      : null;

  return { ...profile, email, avatar };
};

export type ProfileAvatarRow = Omit<ProfileAvatar, 'sizeBytes'> & {
  sizeBytes: DatabaseInteger;
};

export const mapProfileAvatar = (row: ProfileAvatarRow): ProfileAvatar => ({
  ...row,
  sizeBytes: toSafeInteger(row.sizeBytes, 'profile_avatars.size_bytes'),
});

export type AudioAssetRow = Omit<AudioAsset, 'sizeBytes'> & {
  sizeBytes: DatabaseInteger;
};

export const mapAudioAsset = (row: AudioAssetRow | null): AudioAsset | null =>
  row
    ? {
        ...row,
        sizeBytes: toSafeInteger(row.sizeBytes, 'audio_assets.size_bytes'),
      }
    : null;

export type LessonRow = Lesson;
export const mapLesson = (row: LessonRow): Lesson => row;

export type LessonItemJoinedRow = Omit<LessonItem, 'audioAsset'> & {
  audioId: string | null;
  audioBucket: string | null;
  audioObjectKey: string | null;
  audioMimeType: string | null;
  audioSizeBytes: DatabaseInteger | null;
  audioEtag: string | null;
  audioIsPublic: boolean | null;
  audioCreatedBy: string | null;
  audioDeletedAt: Date | null;
  audioCreatedAt: Date | null;
};

export function mapLessonItem(row: LessonItemJoinedRow): LessonItem {
  const {
    audioId,
    audioBucket,
    audioObjectKey,
    audioMimeType,
    audioSizeBytes,
    audioEtag,
    audioIsPublic,
    audioCreatedBy,
    audioDeletedAt,
    audioCreatedAt,
    ...item
  } = row;

  const audioAsset =
    audioId &&
    audioBucket &&
    audioObjectKey &&
    audioMimeType &&
    audioSizeBytes !== null &&
    audioIsPublic !== null &&
    audioCreatedAt
      ? {
          id: audioId,
          bucket: audioBucket,
          objectKey: audioObjectKey,
          mimeType: audioMimeType,
          sizeBytes: toSafeInteger(audioSizeBytes, 'audio_assets.size_bytes'),
          etag: audioEtag,
          isPublic: audioIsPublic,
          createdBy: audioCreatedBy,
          deletedAt: audioDeletedAt,
          createdAt: audioCreatedAt,
        }
      : null;

  return { ...item, audioAsset };
}

export type ContentEventRow = Omit<ContentEvent, 'revision'> & {
  revision: DatabaseInteger;
};

export const mapContentEvent = (row: ContentEventRow): ContentEvent => ({
  ...row,
  revision: toSafeInteger(row.revision, 'content_events.revision'),
});

export type ProgressRow = LessonProgress;
export const mapProgress = (row: ProgressRow): LessonProgress => row;
