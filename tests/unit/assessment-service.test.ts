import assert from 'node:assert/strict';
import test from 'node:test';
import { AssessmentService } from '../../src/application/assessment-service.js';
import type {
  AssessmentRepository,
  Clock,
  CompleteAssessmentOutcome,
  ContentRepository,
  IdGenerator,
  ModelVersionPatch,
  ModelVersionRepository,
  ModelVersionWrite,
  OpaqueTokenCodec,
} from '../../src/domain/ports.js';
import type {
  AssessmentDetail,
  AssessmentResult,
  AssessmentSession,
  ContentEvent,
  Lesson,
  LessonItem,
  ModelVersion,
} from '../../src/domain/models.js';

const actor = { userId: 'user-1', email: 'user@example.test', role: 'user' as const };
const now = new Date('2026-07-23T00:00:00.000Z');
const model: ModelVersion = {
  id: 'model-1',
  version: 'yusro-local-1.0.0',
  sha256: 'a'.repeat(64),
  platform: 'android',
  minimumAppVersion: '1.0.0',
  isActive: true,
  releasedAt: now,
  createdAt: now,
  updatedAt: now,
};
const item: LessonItem = {
  id: '11111111-1111-4111-8111-111111111111',
  lessonCode: 'l001m001',
  exerciseCode: 'c001',
  itemType: 'example',
  transcription: 'بَ',
  latin: 'ba',
  markerPattern: null,
  sortOrder: 1,
  isPublished: true,
  audioAsset: null,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
};

class FixedClock implements Clock {
  now(): Date {
    return now;
  }
}

class FixedIds implements IdGenerator {
  private value = 0;
  uuid(): string {
    this.value += 1;
    return `00000000-0000-4000-8000-${String(this.value).padStart(12, '0')}`;
  }
}

class FakeTokens implements OpaqueTokenCodec {
  issue() {
    return { value: 'nonce-value-which-is-long-enough-123456', digest: 'nonce-digest' };
  }
  digest(value: string) {
    return `digest:${value}`;
  }
}

class FakeContent implements ContentRepository {
  getLessonItemResult: LessonItem | null = item;
  async getLessonItem() {
    return this.getLessonItemResult;
  }
  async getLatestRevision() {
    return 0;
  }
  async getSnapshot() {
    return { lessons: [], items: [], revision: 0 };
  }
  async getChanges(): Promise<{
    events: ContentEvent[];
    latestRevision: number;
    nextRevision: number;
    hasMore: boolean;
    resetRequired: boolean;
  }> {
    return {
      events: [],
      latestRevision: 0,
      nextRevision: 0,
      hasMore: false,
      resetRequired: false,
    };
  }
  async listLessons(): Promise<Lesson[]> {
    return [];
  }
  async getLesson(): Promise<Lesson | null> {
    return null;
  }
  async upsertLesson(): Promise<Lesson> {
    throw new Error('unused');
  }
  async patchLesson(): Promise<Lesson> {
    throw new Error('unused');
  }
  async softDeleteLesson(): Promise<void> {
    throw new Error('unused');
  }
  async listLessonItems(): Promise<LessonItem[]> {
    return [];
  }
  async upsertLessonItem(): Promise<LessonItem> {
    throw new Error('unused');
  }
  async patchLessonItem(): Promise<LessonItem> {
    throw new Error('unused');
  }
  async softDeleteLessonItem(): Promise<void> {
    throw new Error('unused');
  }
  async attachAudioAsset(): Promise<LessonItem> {
    throw new Error('unused');
  }
}

class FakeModels implements ModelVersionRepository {
  active: ModelVersion | null = model;
  async findActive() {
    return this.active;
  }
  async list() {
    return this.active ? [this.active] : [];
  }
  async create(input: ModelVersionWrite) {
    return { ...input, createdAt: now, updatedAt: now };
  }
  async patch(_id: string, input: ModelVersionPatch) {
    if (!this.active) throw new Error('missing');
    this.active = { ...this.active, ...input, updatedAt: now };
    return this.active;
  }
}

class FakeAssessments implements AssessmentRepository {
  session: AssessmentSession | null = null;
  result: AssessmentResult | null = null;
  detail: AssessmentDetail | null = null;
  completion: CompleteAssessmentOutcome = { kind: 'completed' };
  received: Parameters<AssessmentRepository['complete']>[0] | null = null;
  historyItems: Awaited<ReturnType<AssessmentRepository['listCompletedForUser']>> = [];

  async createSession(input: Parameters<AssessmentRepository['createSession']>[0]) {
    this.session = {
      id: input.id,
      userId: input.userId,
      lessonItemId: input.lessonItemId,
      modelVersionId: input.modelVersionId,
      appVersion: input.appVersion,
      status: 'pending',
      expiresAt: input.expiresAt,
      completedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    };
    return this.session;
  }

  async complete(input: Parameters<AssessmentRepository['complete']>[0]) {
    this.received = input;
    this.result = input.result;
    this.detail = {
      session: {
        ...(this.session ?? {
          id: input.sessionId,
          userId: input.userId,
          lessonItemId: item.id,
          modelVersionId: model.id,
          appVersion: '1.0.0',
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
          completedAt: null,
          status: 'pending' as const,
        }),
        status: 'completed',
        completedAt: now,
      },
      model,
      result: input.result,
      metrics: input.metrics.map((metric) => ({ resultId: input.result.id, ...metric })),
      details: input.details,
    };
    return this.completion;
  }

  async getForUser() {
    return this.detail;
  }

  async listCompletedForUser() {
    return this.historyItems;
  }
}

function factory(options: { maxDetailsBytes?: number; maxMetrics?: number } = {}) {
  const assessments = new FakeAssessments();
  const models = new FakeModels();
  const content = new FakeContent();
  const service = new AssessmentService(
    assessments,
    models,
    content,
    new FakeTokens(),
    new FixedIds(),
    new FixedClock(),
    {
      sessionTtlMinutes: 15,
      maxDetailsBytes: options.maxDetailsBytes ?? 524_288,
      maxMetrics: options.maxMetrics ?? 50,
    },
  );
  return { service, assessments, models, content };
}

test('summarizes recent completed assessments for the current user', async () => {
  const { service, assessments } = factory();
  assessments.historyItems = [
    {
      sessionId: '00000000-0000-4000-8000-000000000011',
      lessonItemId: item.id,
      lessonCode: item.lessonCode,
      exerciseCode: item.exerciseCode,
      referenceText: item.transcription,
      overallScore: 80,
      confidence: 0.8,
      modelVersion: model.version,
      submittedAt: now,
      analysis: null,
    },
    {
      sessionId: '00000000-0000-4000-8000-000000000012',
      lessonItemId: '00000000-0000-4000-8000-000000000099',
      lessonCode: 'l001m002',
      exerciseCode: 'l002',
      referenceText: 'تَ',
      overallScore: 100,
      confidence: 0.9,
      modelVersion: model.version,
      submittedAt: now,
      analysis: {
        schemaVersion: 1,
        scoringVersion: 'arabic-grapheme-1.0',
        referenceText: 'تَ',
        recognizedText: 'تَ',
        characterScore: 100,
        wordScore: 100,
        characters: [],
        words: [],
      },
    },
  ];

  const history = await service.history(actor, 30);

  assert.deepEqual(history.overview, {
    attemptCount: 2,
    averageScore: 90,
    bestScore: 100,
    assessedItemCount: 2,
    lessonCount: 2,
  });
  assert.equal(history.items.length, 2);
  assert.equal(history.items[0]?.analysis, null);
  assert.equal(history.items[1]?.analysis?.recognizedText, 'تَ');
});

test('creates a short-lived local NLP session without uploading a recording', async () => {
  const { service, assessments } = factory();
  const result = await service.createSession({
    actor,
    lessonItemId: item.id,
    modelVersion: model.version,
    modelSha256: model.sha256,
    platform: 'android',
    appVersion: '1.2.3',
  });

  assert.equal(result.nonce, 'nonce-value-which-is-long-enough-123456');
  assert.equal(result.trustLevel, 'client_reported');
  assert.equal(assessments.session?.lessonItemId, item.id);
  assert.equal(assessments.session?.modelVersionId, model.id);
  assert.equal(assessments.session?.expiresAt.toISOString(), '2026-07-23T00:15:00.000Z');
});

test('rejects an unknown or inactive local model', async () => {
  const { service, models } = factory();
  models.active = null;
  await assert.rejects(
    () =>
      service.createSession({
        actor,
        lessonItemId: item.id,
        modelVersion: model.version,
        modelSha256: model.sha256,
        platform: 'android',
        appVersion: '1.2.3',
      }),
    { message: 'The local NLP model is not registered or is inactive.' },
  );
});

test('persists normalized metrics and diagnostic JSON as client-reported data', async () => {
  const { service, assessments } = factory();
  await service.createSession({
    actor,
    lessonItemId: item.id,
    modelVersion: model.version,
    modelSha256: model.sha256,
    platform: 'android',
    appVersion: '1.2.3',
  });

  const saved = await service.submitResult({
    actor,
    sessionId: assessments.session?.id ?? '',
    nonce: 'nonce-value-which-is-long-enough-123456',
    idempotencyKey: 'result-attempt-0001',
    overallScore: 87.5,
    confidence: 0.89,
    processingDurationMs: 2630,
    audioSha256: 'B'.repeat(64),
    metrics: [
      { code: 'phoneme_accuracy', value: 91.2, unit: 'percent' },
      { code: 'timing', value: 82.4, unit: 'percent' },
    ],
    details: { phonemes: [{ expected: 'ب', observed: 'ب' }] },
    analysis: null,
  });

  assert.equal(saved.result?.overallScore, 87.5);
  assert.equal(saved.result?.trustLevel, 'client_reported');
  assert.equal(saved.result?.audioSha256, 'b'.repeat(64));
  assert.equal(saved.metrics.length, 2);
  assert.deepEqual(saved.details, { phonemes: [{ expected: 'ب', observed: 'ب' }] });
  assert.equal(assessments.received?.nonceHash, 'digest:nonce-value-which-is-long-enough-123456');
  assert.equal(assessments.received?.idempotencyKeyHash, 'digest:result-attempt-0001');
});

test('returns the existing result for an idempotent replay', async () => {
  const { service, assessments } = factory();
  assessments.completion = { kind: 'replayed' };
  const saved = await service.submitResult({
    actor,
    sessionId: '00000000-0000-4000-8000-000000000001',
    nonce: 'nonce-value-which-is-long-enough-123456',
    idempotencyKey: 'result-attempt-0001',
    overallScore: 80,
    confidence: null,
    processingDurationMs: null,
    audioSha256: null,
    metrics: [],
    details: {},
    analysis: null,
  });
  assert.equal(saved.result?.overallScore, 80);
});

test('rejects invalid scores, duplicate metrics, and oversized diagnostics', async () => {
  const { service } = factory({ maxDetailsBytes: 20 });
  const base = {
    actor,
    sessionId: '00000000-0000-4000-8000-000000000001',
    nonce: 'nonce-value-which-is-long-enough-123456',
    idempotencyKey: 'result-attempt-0001',
    confidence: null,
    processingDurationMs: null,
    audioSha256: null,
    analysis: null,
  };

  await assert.rejects(
    () => service.submitResult({ ...base, overallScore: 101, metrics: [], details: {} }),
    { message: 'Overall score must be between 0 and 100.' },
  );
  await assert.rejects(
    () =>
      service.submitResult({
        ...base,
        overallScore: 90,
        metrics: [
          { code: 'timing', value: 80, unit: null },
          { code: 'timing', value: 81, unit: null },
        ],
        details: {},
      }),
    { message: 'NLP metric codes must be unique.' },
  );
  await assert.rejects(
    () =>
      service.submitResult({
        ...base,
        overallScore: 90,
        metrics: [],
        details: { veryLong: 'x'.repeat(100) },
      }),
    { message: 'NLP details exceed the configured size limit.' },
  );
});

test('stores structured reading assessment under the diagnostic payload', async () => {
  const { service, assessments } = factory();
  const analysis = {
    schemaVersion: 1,
    scoringVersion: 'arabic-grapheme-1.0',
    referenceText: 'بَ',
    recognizedText: 'بِ',
    characterScore: 65,
    wordScore: 65,
    characters: [
      {
        referenceStart: 0,
        referenceEnd: 2,
        expected: 'بَ',
        observed: 'بِ',
        status: 'diacritic_mismatch',
        score: 65,
      },
    ],
    words: [
      {
        referenceStart: 0,
        referenceEnd: 2,
        expected: 'بَ',
        observed: 'بِ',
        status: 'diacritic_mismatch',
        score: 65,
      },
    ],
  };

  await service.submitResult({
    actor,
    sessionId: '00000000-0000-4000-8000-000000000001',
    nonce: 'nonce-value-which-is-long-enough-123456',
    idempotencyKey: 'result-attempt-analysis-0001',
    overallScore: 65,
    confidence: 0.8,
    processingDurationMs: 100,
    audioSha256: null,
    metrics: [],
    details: {},
    analysis,
  });

  assert.deepEqual(assessments.received?.details, { readingAssessment: analysis });
});
