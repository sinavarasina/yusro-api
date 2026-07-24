import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthService } from '../../src/application/auth-service.js';
import type {
  AdminCreateUserInput,
  AdminUpdateUserInput,
  AuthProvider,
  Clock,
  ProfileRepository,
  RegisterInput,
} from '../../src/domain/ports.js';
import type { AuthIdentity, AuthSession, UserProfile } from '../../src/domain/models.js';

const now = new Date('2026-07-22T12:00:00.000Z');

class FixedClock implements Clock {
  now(): Date {
    return now;
  }
}

class FakeAuthProvider implements AuthProvider {
  logoutTokens: string[] = [];
  deletedUsers: string[] = [];

  async register(input: RegisterInput) {
    return {
      identity: { userId: 'user-1', email: input.email },
      session: session('user-1', input.email),
    };
  }

  async login(email: string): Promise<AuthSession> {
    return session('user-1', email);
  }

  async refresh(): Promise<AuthSession> {
    return session('user-1', 'user@example.com');
  }

  async logout(accessToken: string): Promise<void> {
    this.logoutTokens.push(accessToken);
  }

  async verifyAccessToken(): Promise<AuthIdentity> {
    return { userId: 'user-1', email: 'user@example.com' };
  }

  async adminCreateUser(input: AdminCreateUserInput): Promise<AuthIdentity> {
    return { userId: 'created-user', email: input.email };
  }

  async adminUpdateUser(userId: string, input: AdminUpdateUserInput): Promise<AuthIdentity> {
    return { userId, email: input.email ?? null };
  }

  async adminDeleteUser(userId: string): Promise<void> {
    this.deletedUsers.push(userId);
  }

  async adminListUsers() {
    return { users: [{ userId: 'user-1', email: 'user@example.com' }], total: 1 };
  }
}

class FakeProfiles implements ProfileRepository {
  profile: UserProfile = profileFactory();
  touchCalls: Array<{ userId: string; at: Date }> = [];
  ensureInputs: Array<{ userId: string; displayName: string | null; role?: 'user' | 'admin' }> = [];
  failEnsure = false;

  async ensureProfile(input: {
    userId: string;
    displayName: string | null;
    role?: 'user' | 'admin';
  }) {
    if (this.failEnsure) throw new Error('profile write failed');
    this.ensureInputs.push(input);
    this.profile = {
      ...this.profile,
      userId: input.userId,
      displayName: input.displayName,
      role: input.role ?? this.profile.role,
    };
    return this.profile;
  }

  async getByUserId(userId: string) {
    return this.profile.userId === userId ? this.profile : null;
  }

  async getByUserIds(userIds: readonly string[]) {
    return userIds.includes(this.profile.userId) ? [this.profile] : [];
  }

  async update(userId: string, input: AdminUpdateUserInput) {
    this.profile = {
      ...this.profile,
      userId,
      displayName:
        input.displayName === undefined ? this.profile.displayName : input.displayName,
      role: input.role ?? this.profile.role,
      disabledAt:
        input.disabled === undefined
          ? this.profile.disabledAt
          : input.disabled
            ? now
            : null,
    };
    return this.profile;
  }

  async updateSelf(
    userId: string,
    input: { displayName?: string; phone?: string | null; school?: string | null },
  ) {
    this.profile = {
      ...this.profile,
      userId,
      displayName: input.displayName ?? this.profile.displayName,
      phone: input.phone === undefined ? this.profile.phone : input.phone,
      school: input.school === undefined ? this.profile.school : input.school,
    };
    return this.profile;
  }

  async touchLastSeen(userId: string, at: Date) {
    this.touchCalls.push({ userId, at });
    this.profile = { ...this.profile, lastSeenAt: at };
    return at;
  }
}

test('login updates last seen and returns the profile', async () => {
  const authProvider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  const service = new AuthService(authProvider, profiles, new FixedClock());

  const result = await service.login('user@example.com', 'valid-password');

  assert.equal(result.profile.userId, 'user-1');
  assert.equal(result.profile.email, 'user@example.com');
  assert.deepEqual(profiles.touchCalls, [{ userId: 'user-1', at: now }]);
});

test('disabled account is logged out immediately after login', async () => {
  const authProvider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.profile = { ...profiles.profile, disabledAt: now };
  const service = new AuthService(authProvider, profiles, new FixedClock());

  await assert.rejects(() => service.login('user@example.com', 'valid-password'), {
    message: 'The account is disabled.',
  });
  assert.deepEqual(authProvider.logoutTokens, ['access-token']);
});

test('admin-created account persists the requested authoritative role', async () => {
  const profiles = new FakeProfiles();
  const service = new AuthService(new FakeAuthProvider(), profiles, new FixedClock());

  const profile = await service.adminCreateUser({
    email: 'new-admin@example.com',
    password: 'valid-password',
    displayName: 'New Admin',
    role: 'admin',
  });

  assert.equal(profile.role, 'admin');
  assert.equal(profiles.ensureInputs[0]?.role, 'admin');
});

test('admin user creation compensates when profile creation fails', async () => {
  const authProvider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.failEnsure = true;
  const service = new AuthService(authProvider, profiles, new FixedClock());

  await assert.rejects(() =>
    service.adminCreateUser({
      email: 'new@example.com',
      password: 'valid-password',
      displayName: 'New User',
      role: 'user',
    }),
  );
  assert.deepEqual(authProvider.deletedUsers, ['created-user']);
});

test('administrator cannot delete their own account', async () => {
  const service = new AuthService(
    new FakeAuthProvider(),
    new FakeProfiles(),
    new FixedClock(),
  );

  await assert.rejects(
    () =>
      service.adminDeleteUser(
        { userId: 'user-1', email: 'admin@example.com', role: 'admin' },
        'user-1',
      ),
    { message: 'An administrator cannot delete their own active account.' },
  );
});

function session(userId: string, email: string): AuthSession {
  return {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresIn: 3600,
    expiresAt: 1_800_000_000,
    tokenType: 'bearer',
    user: { id: userId, email },
  };
}

function profileFactory(): UserProfile {
  return {
    userId: 'user-1',
    email: null,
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

test('register creates a matching application profile', async () => {
  const provider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  const service = new AuthService(provider, profiles, new FixedClock());

  const result = await service.register({
    email: 'new@example.com',
    password: 'valid-password',
    displayName: 'New User',
  });

  assert.equal(result.profile.displayName, 'New User');
  assert.equal(result.profile.email, 'new@example.com');
  assert.equal(result.session?.user.email, 'new@example.com');
});

test('refresh requires an existing enabled profile', async () => {
  const service = new AuthService(
    new FakeAuthProvider(),
    new FakeProfiles(),
    new FixedClock(),
  );
  const result = await service.refresh('refresh-token');
  assert.equal(result.session.user.id, 'user-1');
});

test('authenticate resolves authoritative role from profile storage', async () => {
  const profiles = new FakeProfiles();
  profiles.profile = { ...profiles.profile, role: 'admin' };
  const service = new AuthService(new FakeAuthProvider(), profiles, new FixedClock());

  const actor = await service.authenticate('access-token');

  assert.equal(actor.role, 'admin');
  assert.equal(actor.email, 'user@example.com');
});

test('heartbeat is throttled by repository and profile can be read', async () => {
  const profiles = new FakeProfiles();
  const service = new AuthService(new FakeAuthProvider(), profiles, new FixedClock());
  const actor = { userId: 'user-1', email: 'user@example.com', role: 'user' as const };

  const touched = await service.heartbeat(actor);
  const profile = await service.getProfile(actor);

  assert.equal(touched.toISOString(), now.toISOString());
  assert.equal(profile.userId, actor.userId);
  assert.equal(profile.email, actor.email);
});

test('admin update and list map auth identities onto profiles', async () => {
  const profiles = new FakeProfiles();
  const service = new AuthService(new FakeAuthProvider(), profiles, new FixedClock());

  const updated = await service.adminUpdateUser(
    { userId: 'different-admin', email: 'admin@example.com', role: 'admin' },
    'user-1',
    {
    email: 'renamed@example.com',
    displayName: 'Renamed',
      role: 'admin',
    },
  );
  const listed = await service.adminListUsers(1, 50);

  assert.equal(updated.displayName, 'Renamed');
  assert.equal(updated.role, 'admin');
  assert.equal(updated.email, 'renamed@example.com');
  assert.equal(listed.total, 1);
  assert.equal(listed.users[0]?.email, 'user@example.com');
});



test('administrator cannot disable or demote their own active account', async () => {
  const service = new AuthService(
    new FakeAuthProvider(),
    new FakeProfiles(),
    new FixedClock(),
  );
  const actor = { userId: 'user-1', email: 'admin@example.com', role: 'admin' as const };

  await assert.rejects(
    () => service.adminUpdateUser(actor, actor.userId, { disabled: true }),
    { message: 'An administrator cannot disable or demote their own active account.' },
  );
  await assert.rejects(
    () => service.adminUpdateUser(actor, actor.userId, { role: 'user' }),
    { message: 'An administrator cannot disable or demote their own active account.' },
  );
});

test('admin can delete another existing user', async () => {
  const provider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.profile = { ...profiles.profile, userId: 'other-user' };
  const service = new AuthService(provider, profiles, new FixedClock());

  await service.adminDeleteUser(
    { userId: 'admin-user', email: 'admin@example.com', role: 'admin' },
    'other-user',
  );

  assert.deepEqual(provider.deletedUsers, ['other-user']);
});


test('registration compensates the auth identity when profile persistence fails', async () => {
  const provider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.failEnsure = true;
  const service = new AuthService(provider, profiles, new FixedClock());

  await assert.rejects(() =>
    service.register({
      email: 'new@example.com',
      password: 'valid-password',
      displayName: 'New User',
    }),
  );
  assert.deepEqual(provider.deletedUsers, ['user-1']);
});

test('refresh updates last seen so an app-open session counts as activity', async () => {
  const profiles = new FakeProfiles();
  const service = new AuthService(new FakeAuthProvider(), profiles, new FixedClock());

  await service.refresh('refresh-token');

  assert.deepEqual(profiles.touchCalls, [{ userId: 'user-1', at: now }]);
});

test('refresh revokes the rotated session when the profile is missing', async () => {
  const provider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.profile = { ...profiles.profile, userId: 'different-user' };
  const service = new AuthService(provider, profiles, new FixedClock());

  await assert.rejects(() => service.refresh('refresh-token'), {
    message: 'The account profile no longer exists.',
  });
  assert.deepEqual(provider.logoutTokens, ['access-token']);
});

test('refresh revokes the rotated session when the account is disabled', async () => {
  const provider = new FakeAuthProvider();
  const profiles = new FakeProfiles();
  profiles.profile = { ...profiles.profile, disabledAt: now };
  const service = new AuthService(provider, profiles, new FixedClock());

  await assert.rejects(() => service.refresh('refresh-token'), {
    message: 'The account is disabled.',
  });
  assert.deepEqual(provider.logoutTokens, ['access-token']);
});
