import assert from 'node:assert/strict';
import test from 'node:test';
import { ProfileService } from '../../src/application/profile-service.js';
import type { Actor, ProfileAvatar, UserProfile } from '../../src/domain/models.js';
import type {
  Clock,
  IdGenerator,
  ObjectMetadata,
  ObjectStorage,
  PresignedUpload,
  ProfileAvatarRepository,
  ProfileAvatarUploadReservation,
  ProfileRepository,
  SelfProfileUpdateInput,
} from '../../src/domain/ports.js';

const now = new Date('2026-07-24T00:00:00.000Z');
const actor: Actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  role: 'user',
};

class FixedClock implements Clock {
  now() {
    return now;
  }
}

class FixedIds implements IdGenerator {
  uuid() {
    return '00000000-0000-4000-8000-000000000099';
  }
}

class FakeProfiles implements ProfileRepository {
  profile: UserProfile = profileFactory();

  constructor(private readonly avatars: FakeAvatars) {}

  async ensureProfile() {
    return this.profile;
  }
  async getByUserId(userId: string) {
    return userId === this.profile.userId ? { ...this.profile, avatar: this.avatars.avatar } : null;
  }
  async getByUserIds() {
    return [this.profile];
  }
  async update() {
    return this.profile;
  }
  async updateSelf(_userId: string, input: SelfProfileUpdateInput) {
    this.profile = {
      ...this.profile,
      displayName: input.displayName ?? this.profile.displayName,
      phone: input.phone === undefined ? this.profile.phone : input.phone,
      school: input.school === undefined ? this.profile.school : input.school,
    };
    return this.profile;
  }
  async touchLastSeen() {
    return now;
  }
}

class FakeAvatars implements ProfileAvatarRepository {
  reservation: ProfileAvatarUploadReservation | null = null;
  avatar: ProfileAvatar | null = null;

  async reserveUpload(input: {
    id: string;
    userId: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
  }) {
    this.reservation = { ...input, status: 'reserved' };
  }

  async getReservation() {
    return this.reservation;
  }

  async finalizeUpload(input: {
    reservationId: string;
    userId: string;
    sizeBytes: number;
    etag: string | null;
  }) {
    if (!this.reservation) throw new Error('missing reservation');
    this.avatar = {
      id: input.reservationId,
      userId: input.userId,
      bucket: this.reservation.bucket,
      objectKey: this.reservation.objectKey,
      mimeType: this.reservation.mimeType,
      sizeBytes: input.sizeBytes,
      etag: input.etag,
      createdAt: now,
      updatedAt: now,
    };
    return this.avatar;
  }

  async removeForUser() {
    this.avatar = null;
  }
}

class FakeStorage implements ObjectStorage {
  metadata: ObjectMetadata = { sizeBytes: 1234, mimeType: 'image/jpeg', etag: 'etag-1' };

  async createUploadUrl(): Promise<PresignedUpload> {
    return {
      url: 'https://storage.example.test/upload',
      headers: { 'content-type': 'image/jpeg' },
      expiresAt: new Date(now.getTime() + 900_000),
    };
  }
  async createDownloadUrl(): Promise<never> {
    throw new Error('unused');
  }
  async headObject() {
    return this.metadata;
  }
  async deleteObject() {}
  publicUrl(bucket: string, objectKey: string) {
    return `https://cdn.example.test/${bucket}/${objectKey}`;
  }
}

function service() {
  const avatars = new FakeAvatars();
  const profiles = new FakeProfiles(avatars);
  const storage = new FakeStorage();
  const instance = new ProfileService(
    profiles,
    avatars,
    storage,
    new FixedIds(),
    new FixedClock(),
    {
      avatarBucket: 'profile-avatars',
      maxAvatarBytes: 2 * 1024 * 1024,
      presignedUrlTtlSeconds: 900,
    },
  );
  return { instance, profiles, avatars, storage };
}

test('profile update keeps account identity outside the editable profile fields', async () => {
  const { instance } = service();
  const result = await instance.update(actor, {
    displayName: 'Updated User',
    phone: '081234567890',
    school: 'Yusro School',
  });

  assert.equal(result.email, actor.email);
  assert.equal(result.displayName, 'Updated User');
  assert.equal(result.phone, '081234567890');
  assert.equal(result.school, 'Yusro School');
});

test('avatar upload is reserved under an opaque public object key', async () => {
  const { instance, avatars } = service();
  const upload = await instance.createAvatarUpload({
    actor,
    mimeType: 'image/jpeg',
    sizeBytes: 1234,
  });

  assert.equal(upload.objectKey, 'avatars/00000000-0000-4000-8000-000000000099.jpg');
  assert.equal(avatars.reservation?.userId, actor.userId);
  assert.equal(avatars.reservation?.expectedSizeBytes, 1234);
});

test('finalized avatar is exposed as API metadata without storage credentials', async () => {
  const { instance } = service();
  await instance.createAvatarUpload({ actor, mimeType: 'image/jpeg', sizeBytes: 1234 });
  const result = await instance.finalizeAvatarUpload({
    actor,
    uploadId: '00000000-0000-4000-8000-000000000099',
    objectKey: 'avatars/00000000-0000-4000-8000-000000000099.jpg',
  });
  const refreshed = await instance.get(actor);

  assert.equal(result.avatar?.available, true);
  assert.equal(refreshed.avatar?.available, true);
  assert.match(refreshed.avatar?.url ?? '', /^https:\/\/cdn\.example\.test\//);
});

function profileFactory(): UserProfile {
  return {
    userId: actor.userId,
    email: actor.email,
    displayName: 'User',
    phone: null,
    school: null,
    role: 'user',
    avatar: null,
    disabledAt: null,
    lastSeenAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
