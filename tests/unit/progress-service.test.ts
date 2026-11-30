import assert from 'node:assert/strict';
import test from 'node:test';
import { ProgressService } from '../../src/application/progress-service.js';
import type { Actor, LessonProgress } from '../../src/domain/models.js';
import type { Clock, ProgressRepository } from '../../src/domain/ports.js';

const now = new Date('2026-07-22T12:00:00.000Z');
const actor: Actor = { userId: 'user-1', email: 'user@example.com', role: 'user' };

class FixedClock implements Clock {
  now() {
    return now;
  }
}

class FakeProgress implements ProgressRepository {
  saved: LessonProgress[] = [];
  async listForUser(userId: string) {
    return this.saved.filter((item) => item.userId === userId);
  }
  async upsert(input: {
    userId: string;
    lessonCode: string;
    status: 'started' | 'completed';
    now: Date;
  }) {
    const value: LessonProgress = {
      userId: input.userId,
      lessonCode: input.lessonCode,
      status: input.status,
      startedAt: input.now,
      completedAt: input.status === 'completed' ? input.now : null,
      updatedAt: input.now,
    };
    this.saved = this.saved.filter(
      (item) => !(item.userId === input.userId && item.lessonCode === input.lessonCode),
    );
    this.saved.push(value);
    return value;
  }
}

test('progress uses stable lesson code instead of a hash-derived identifier', async () => {
  const repository = new FakeProgress();
  const service = new ProgressService(repository, new FixedClock());

  const saved = await service.upsert(actor, 'l001m001', 'completed');

  assert.equal(saved.lessonCode, 'l001m001');
  assert.equal(saved.status, 'completed');
  assert.equal(saved.completedAt?.toISOString(), now.toISOString());
});

test('progress rejects malformed lesson identifiers before repository access', () => {
  const repository = new FakeProgress();
  const service = new ProgressService(repository, new FixedClock());

  assert.throws(() => service.upsert(actor, '12345', 'completed'), {
    message: 'Lesson code must match lNNNmNNN.',
  });
});
