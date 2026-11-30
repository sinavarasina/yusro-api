import {
  AppError,
  audioNotAvailable,
  audioStorageUnavailable,
  badRequest,
  notFound,
} from '../domain/errors.js';
import { requireExerciseCode, requireLessonCode } from '../domain/identifiers.js';
import type { Actor, Lesson, LessonItem } from '../domain/models.js';
import type {
  AudioAssetRepository,
  Clock,
  ContentRepository,
  IdGenerator,
  LessonItemPatch,
  LessonItemWrite,
  LessonPatch,
  LessonWrite,
  ObjectMetadata,
  ObjectStorage,
  PresignedDownload,
} from '../domain/ports.js';

const ALLOWED_AUDIO_TYPES = new Set(['audio/mpeg', 'audio/mp3']);

export type LessonItemResponse = Omit<LessonItem, 'audioAsset'> & {
  audio:
    | {
        available: false;
        reason: 'AUDIO_NOT_AVAILABLE';
      }
    | {
        available: true;
        url: string;
        version: string;
        mimeType: string;
        sizeBytes: number;
      };
};

export type AudioDownloadTicket = {
  assetId: string;
  downloadUrl: string;
  expiresAt: Date;
  expiresInSeconds: number;
  etag: string;
  sizeBytes: number;
  contentType: string;
};

export class ContentService {
  constructor(
    private readonly content: ContentRepository,
    private readonly assets: AudioAssetRepository,
    private readonly storage: ObjectStorage,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
    private readonly options: {
      lessonAudioBucket: string;
      maxLessonAudioBytes: number;
      presignedUrlTtlSeconds: number;
    },
  ) {}

  async getSnapshot(): Promise<{
    revision: number;
    lessons: Lesson[];
    items: LessonItemResponse[];
  }> {
    const snapshot = await this.content.getSnapshot();
    return {
      revision: snapshot.revision,
      lessons: snapshot.lessons,
      items: snapshot.items.map((item) => this.toItemResponse(item)),
    };
  }

  getChanges(afterRevision: number, limit: number) {
    return this.content.getChanges(afterRevision, limit);
  }

  listLessons(includeDeleted: boolean) {
    return this.content.listLessons(includeDeleted);
  }

  upsertLesson(input: LessonWrite) {
    requireLessonCode(input.code);
    return this.content.upsertLesson(input);
  }

  patchLesson(code: string, input: LessonPatch) {
    requireLessonCode(code);
    return this.content.patchLesson(code, input);
  }

  deleteLesson(code: string, actor: Actor) {
    requireLessonCode(code);
    return this.content.softDeleteLesson(code, actor);
  }

  listLessonItems(lessonCode: string, includeDeleted: boolean) {
    requireLessonCode(lessonCode);
    return this.content.listLessonItems(lessonCode, includeDeleted);
  }

  upsertLessonItem(input: LessonItemWrite) {
    requireLessonCode(input.lessonCode);
    requireExerciseCode(input.exerciseCode);
    return this.content.upsertLessonItem(input);
  }

  patchLessonItem(id: string, input: LessonItemPatch) {
    return this.content.patchLessonItem(id, input);
  }

  deleteLessonItem(id: string, actor: Actor) {
    return this.content.softDeleteLessonItem(id, actor);
  }

  async createLessonAudioUpload(input: {
    actor: Actor;
    lessonItemId: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{
    uploadId: string;
    objectKey: string;
    uploadUrl: string;
    requiredHeaders: Record<string, string>;
    expiresAt: Date;
  }> {
    if (!ALLOWED_AUDIO_TYPES.has(input.mimeType)) {
      throw badRequest('Only MP3 lesson audio is accepted.');
    }
    assertLessonAudioSize(input.sizeBytes, this.options.maxLessonAudioBytes);
    const item = await this.content.getLessonItem(input.lessonItemId);
    if (!item || item.deletedAt) {
      throw notFound('Lesson item was not found.');
    }

    const uploadId = this.ids.uuid();
    const objectKey = `lessons/${item.lessonCode}/${item.exerciseCode}-${uploadId}.mp3`;
    const upload = await this.storage.createUploadUrl({
      bucket: this.options.lessonAudioBucket,
      objectKey,
      mimeType: 'audio/mpeg',
      sizeBytes: input.sizeBytes,
      expiresInSeconds: this.options.presignedUrlTtlSeconds,
    });
    await this.assets.reserveLessonUpload({
      id: uploadId,
      lessonItemId: item.id,
      createdBy: input.actor.userId,
      bucket: this.options.lessonAudioBucket,
      objectKey,
      mimeType: 'audio/mpeg',
      expectedSizeBytes: input.sizeBytes,
      expiresAt: upload.expiresAt,
      now: this.clock.now(),
    });

    return {
      uploadId,
      objectKey,
      uploadUrl: upload.url,
      requiredHeaders: upload.headers,
      expiresAt: upload.expiresAt,
    };
  }

  async finalizeLessonAudio(input: {
    actor: Actor;
    lessonItemId: string;
    uploadId: string;
    objectKey: string;
  }): Promise<LessonItemResponse> {
    const reservation = await this.assets.getLessonUploadReservation({
      id: input.uploadId,
      lessonItemId: input.lessonItemId,
      createdBy: input.actor.userId,
    });
    if (!reservation) {
      throw notFound('Lesson audio upload reservation was not found.');
    }
    if (
      reservation.objectKey !== input.objectKey ||
      reservation.bucket !== this.options.lessonAudioBucket
    ) {
      throw badRequest('The upload does not match its reservation.');
    }

    if (reservation.status === 'finalized') {
      const item = await this.content.getLessonItem(input.lessonItemId);
      if (!item || item.audioAsset?.id !== input.uploadId) {
        throw notFound('Finalized lesson audio was not found.');
      }
      return this.toItemResponse(item);
    }
    if (reservation.status !== 'reserved' || reservation.expiresAt <= this.clock.now()) {
      throw notFound('Lesson audio upload reservation has expired.');
    }

    const metadata = await this.storage.headObject(reservation.bucket, reservation.objectKey);
    if (metadata.sizeBytes !== reservation.expectedSizeBytes) {
      throw badRequest('The uploaded lesson audio size does not match the reservation.', {
        expectedSizeBytes: reservation.expectedSizeBytes,
        actualSizeBytes: metadata.sizeBytes,
      });
    }
    assertLessonAudioSize(metadata.sizeBytes, this.options.maxLessonAudioBytes);
    if (metadata.mimeType && !ALLOWED_AUDIO_TYPES.has(metadata.mimeType)) {
      throw badRequest('The uploaded object is not an MP3 audio file.');
    }

    const updated = await this.assets.finalizeLessonUpload({
      reservationId: reservation.id,
      lessonItemId: reservation.lessonItemId,
      createdBy: input.actor.userId,
      sizeBytes: metadata.sizeBytes,
      etag: metadata.etag,
      now: this.clock.now(),
    });
    return this.toItemResponse(updated);
  }

  async removeLessonAudio(lessonItemId: string): Promise<LessonItemResponse> {
    const item = await this.content.getLessonItem(lessonItemId);
    if (!item || item.deletedAt) {
      throw notFound('Lesson item was not found.');
    }
    const currentAsset = item.audioAsset;
    const updated = await this.content.attachAudioAsset(item.id, null);
    if (currentAsset) {
      await this.assets.softDelete(currentAsset.id);
    }
    return this.toItemResponse(updated);
  }

  async createAudioDownloadTicket(assetId: string): Promise<AudioDownloadTicket> {
    const asset = await this.assets.getById(assetId);
    if (!asset || asset.deletedAt || !asset.isPublic) {
      throw audioNotAvailable();
    }

    let metadata: ObjectMetadata;
    try {
      metadata = await this.storage.headObject(asset.bucket, asset.objectKey);
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_FOUND') {
        throw audioNotAvailable();
      }
      throw audioStorageUnavailable(error);
    }

    const etag = metadata.etag;
    const metadataIsValid =
      metadata.sizeBytes > 0 &&
      metadata.sizeBytes === asset.sizeBytes &&
      (!asset.etag || asset.etag === etag) &&
      (!metadata.mimeType || ALLOWED_AUDIO_TYPES.has(metadata.mimeType));
    if (!metadataIsValid || !etag) {
      throw audioStorageUnavailable();
    }

    let download: PresignedDownload;
    try {
      download = await this.storage.createDownloadUrl({
        bucket: asset.bucket,
        objectKey: asset.objectKey,
        expiresInSeconds: this.options.presignedUrlTtlSeconds,
      });
    } catch (error) {
      throw audioStorageUnavailable(error);
    }

    return {
      assetId: asset.id,
      downloadUrl: download.url,
      expiresAt: download.expiresAt,
      expiresInSeconds: this.options.presignedUrlTtlSeconds,
      etag,
      sizeBytes: metadata.sizeBytes,
      contentType: metadata.mimeType ?? asset.mimeType,
    };
  }

  private toItemResponse(item: LessonItem): LessonItemResponse {
    const { audioAsset, ...base } = item;
    if (!audioAsset || audioAsset.deletedAt) {
      return {
        ...base,
        audio: { available: false, reason: 'AUDIO_NOT_AVAILABLE' },
      };
    }
    return {
      ...base,
      audio: {
        available: true,
        url: `/v1/content/audio/${audioAsset.id}/download-ticket`,
        version: audioAsset.etag ?? audioAsset.id,
        mimeType: audioAsset.mimeType,
        sizeBytes: audioAsset.sizeBytes,
      },
    };
  }
}

function assertLessonAudioSize(sizeBytes: number, limitBytes: number): void {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > limitBytes) {
    throw badRequest('Lesson audio exceeds the configured size limit.', {
      sizeBytes,
      limitBytes,
    });
  }
}
