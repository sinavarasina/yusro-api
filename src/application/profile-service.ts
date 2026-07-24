import { badRequest, notFound } from '../domain/errors.js';
import type { Actor, UserProfile } from '../domain/models.js';
import type {
  Clock,
  IdGenerator,
  ObjectStorage,
  ProfileAvatarRepository,
  ProfileRepository,
  SelfProfileUpdateInput,
} from '../domain/ports.js';

const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type UserProfileResponse = Omit<UserProfile, 'avatar'> & {
  avatar: null | {
    available: true;
    url: string;
    version: string;
    mimeType: string;
    sizeBytes: number;
  };
};

export class ProfileService {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly avatars: ProfileAvatarRepository,
    private readonly storage: ObjectStorage,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
    private readonly options: {
      avatarBucket: string;
      maxAvatarBytes: number;
      presignedUrlTtlSeconds: number;
    },
  ) {}

  toResponse(profile: UserProfile): UserProfileResponse {
    const { avatar, ...base } = profile;
    return {
      ...base,
      avatar: avatar
        ? {
            available: true,
            url: this.storage.publicUrl(avatar.bucket, avatar.objectKey),
            version: avatar.etag ?? avatar.id,
            mimeType: avatar.mimeType,
            sizeBytes: avatar.sizeBytes,
          }
        : null,
    };
  }

  async get(actor: Actor): Promise<UserProfileResponse> {
    return this.toResponse(await this.requireProfile(actor));
  }

  async update(actor: Actor, input: SelfProfileUpdateInput): Promise<UserProfileResponse> {
    const updated = await this.profiles.updateSelf(actor.userId, input);
    return this.toResponse({ ...updated, email: actor.email });
  }

  async createAvatarUpload(input: {
    actor: Actor;
    mimeType: string;
    sizeBytes: number;
  }): Promise<{
    uploadId: string;
    objectKey: string;
    uploadUrl: string;
    requiredHeaders: Record<string, string>;
    expiresAt: Date;
  }> {
    if (!ALLOWED_AVATAR_TYPES.has(input.mimeType)) {
      throw badRequest('Only JPEG, PNG, or WebP profile images are accepted.');
    }
    assertAvatarSize(input.sizeBytes, this.options.maxAvatarBytes);

    const uploadId = this.ids.uuid();
    const extension = extensionFor(input.mimeType);
    const objectKey = `avatars/${uploadId}.${extension}`;
    const upload = await this.storage.createUploadUrl({
      bucket: this.options.avatarBucket,
      objectKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresInSeconds: this.options.presignedUrlTtlSeconds,
    });
    await this.avatars.reserveUpload({
      id: uploadId,
      userId: input.actor.userId,
      bucket: this.options.avatarBucket,
      objectKey,
      mimeType: input.mimeType,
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

  async finalizeAvatarUpload(input: {
    actor: Actor;
    uploadId: string;
    objectKey: string;
  }): Promise<UserProfileResponse> {
    const reservation = await this.avatars.getReservation({
      id: input.uploadId,
      userId: input.actor.userId,
    });
    if (!reservation) {
      throw notFound('Profile avatar upload reservation was not found.');
    }
    if (
      reservation.bucket !== this.options.avatarBucket ||
      reservation.objectKey !== input.objectKey
    ) {
      throw badRequest('The profile image upload does not match its reservation.');
    }
    if (reservation.status !== 'reserved' || reservation.expiresAt <= this.clock.now()) {
      throw notFound('Profile avatar upload reservation has expired.');
    }

    const metadata = await this.storage.headObject(reservation.bucket, reservation.objectKey);
    if (metadata.sizeBytes !== reservation.expectedSizeBytes) {
      throw badRequest('The uploaded profile image size does not match the reservation.', {
        expectedSizeBytes: reservation.expectedSizeBytes,
        actualSizeBytes: metadata.sizeBytes,
      });
    }
    assertAvatarSize(metadata.sizeBytes, this.options.maxAvatarBytes);
    if (metadata.mimeType && metadata.mimeType !== reservation.mimeType) {
      throw badRequest('The uploaded profile image type does not match the reservation.');
    }

    await this.avatars.finalizeUpload({
      reservationId: reservation.id,
      userId: input.actor.userId,
      sizeBytes: metadata.sizeBytes,
      etag: metadata.etag,
      now: this.clock.now(),
    });
    return this.get(input.actor);
  }

  async removeAvatar(actor: Actor): Promise<UserProfileResponse> {
    await this.avatars.removeForUser(actor.userId, this.clock.now());
    return this.get(actor);
  }

  private async requireProfile(actor: Actor): Promise<UserProfile> {
    const profile = await this.profiles.getByUserId(actor.userId);
    if (!profile) throw notFound('User profile was not found.');
    return { ...profile, email: actor.email };
  }
}

function assertAvatarSize(sizeBytes: number, limitBytes: number): void {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > limitBytes) {
    throw badRequest('Profile image exceeds the configured size limit.', {
      sizeBytes,
      limitBytes,
    });
  }
}

function extensionFor(mimeType: string): string {
  return whenMime(mimeType, { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' });
}

function whenMime<T>(mimeType: string, values: Record<string, T>): T {
  const value = values[mimeType];
  if (value === undefined) throw badRequest('Unsupported profile image type.');
  return value;
}
