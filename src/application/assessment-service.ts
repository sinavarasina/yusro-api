import { badRequest, conflict, notFound } from '../domain/errors.js';
import type {
  Actor,
  AssessmentDetail,
  AssessmentHistory,
  AssessmentMetric,
  DevicePlatform,
  JsonObject,
  ModelVersion,
} from '../domain/models.js';
import type {
  AssessmentRepository,
  Clock,
  ContentRepository,
  IdGenerator,
  ModelVersionPatch,
  ModelVersionRepository,
  OpaqueTokenCodec,
} from '../domain/ports.js';

export type LocalNlpMetric = Omit<AssessmentMetric, 'resultId'>;

export class AssessmentService {
  constructor(
    private readonly assessments: AssessmentRepository,
    private readonly models: ModelVersionRepository,
    private readonly content: ContentRepository,
    private readonly tokens: OpaqueTokenCodec,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
    private readonly options: {
      sessionTtlMinutes: number;
      maxDetailsBytes: number;
      maxMetrics: number;
    },
  ) {}

  async history(actor: Actor, limit: number): Promise<AssessmentHistory> {
    const items = await this.assessments.listCompletedForUser(actor.userId, limit);
    const scores = items.map((item) => Number(item.overallScore));
    const averageScore =
      scores.length === 0 ? 0 : scores.reduce((total, score) => total + score, 0) / scores.length;
    return {
      overview: {
        attemptCount: items.length,
        averageScore: Math.round(averageScore * 10) / 10,
        bestScore: scores.length === 0 ? 0 : Math.max(...scores),
        assessedItemCount: new Set(items.map((item) => item.lessonItemId)).size,
        lessonCount: new Set(items.map((item) => item.lessonCode)).size,
      },
      items,
    };
  }

  async createSession(input: {
    actor: Actor;
    lessonItemId: string;
    modelVersion: string;
    modelSha256: string;
    platform: DevicePlatform;
    appVersion: string;
  }): Promise<{
    sessionId: string;
    nonce: string;
    expiresAt: Date;
    trustLevel: 'client_reported';
    model: ModelVersion;
  }> {
    const item = await this.content.getLessonItem(input.lessonItemId);
    if (!item || item.deletedAt || !item.isPublished) {
      throw notFound('Lesson item was not found.');
    }

    const model = await this.models.findActive({
      version: input.modelVersion,
      sha256: input.modelSha256.toLowerCase(),
      platform: input.platform,
    });
    if (!model) {
      throw badRequest('The local NLP model is not registered or is inactive.', {
        modelVersion: input.modelVersion,
        platform: input.platform,
      });
    }

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.options.sessionTtlMinutes * 60_000);
    const nonce = this.tokens.issue();
    const session = await this.assessments.createSession({
      id: this.ids.uuid(),
      userId: input.actor.userId,
      lessonItemId: item.id,
      modelVersionId: model.id,
      appVersion: input.appVersion,
      nonceHash: nonce.digest,
      expiresAt,
      now,
    });

    return {
      sessionId: session.id,
      nonce: nonce.value,
      expiresAt: session.expiresAt,
      trustLevel: 'client_reported',
      model,
    };
  }

  async submitResult(input: {
    actor: Actor;
    sessionId: string;
    nonce: string;
    idempotencyKey: string;
    overallScore: number;
    confidence: number | null;
    processingDurationMs: number | null;
    audioSha256: string | null;
    metrics: LocalNlpMetric[];
    details: JsonObject;
    analysis: JsonObject | null;
  }): Promise<AssessmentDetail> {
    assertScore(input.overallScore);
    assertConfidence(input.confidence);
    assertProcessingDuration(input.processingDurationMs);
    assertMetrics(input.metrics, this.options.maxMetrics);
    const details: JsonObject =
      input.analysis === null
        ? input.details
        : { ...input.details, readingAssessment: input.analysis };
    assertDetailsSize(details, this.options.maxDetailsBytes);

    const now = this.clock.now();
    const outcome = await this.assessments.complete({
      sessionId: input.sessionId,
      userId: input.actor.userId,
      nonceHash: this.tokens.digest(input.nonce),
      idempotencyKeyHash: this.tokens.digest(input.idempotencyKey),
      result: {
        id: this.ids.uuid(),
        sessionId: input.sessionId,
        overallScore: input.overallScore,
        confidence: input.confidence,
        processingDurationMs: input.processingDurationMs,
        audioSha256: input.audioSha256?.toLowerCase() ?? null,
        trustLevel: 'client_reported',
        submittedAt: now,
      },
      metrics: input.metrics,
      details,
      now,
    });

    switch (outcome.kind) {
      case 'not_found':
        throw notFound('Assessment session was not found.');
      case 'expired':
        throw conflict('Assessment session has expired.');
      case 'invalid_nonce':
        throw badRequest('Assessment nonce is invalid.');
      case 'idempotency_conflict':
        throw conflict('Assessment session was already completed by another request.');
      case 'completed':
      case 'replayed': {
        const detail = await this.assessments.getForUser(input.sessionId, input.actor.userId);
        if (!detail) throw notFound('Saved assessment result was not found.');
        return detail;
      }
    }
  }

  async getResult(actor: Actor, sessionId: string): Promise<AssessmentDetail> {
    const result = await this.assessments.getForUser(sessionId, actor.userId);
    if (!result) throw notFound('Assessment session was not found.');
    return result;
  }

  listModels(includeInactive: boolean): Promise<ModelVersion[]> {
    return this.models.list(includeInactive);
  }

  createModel(input: {
    version: string;
    sha256: string;
    platform: DevicePlatform;
    minimumAppVersion: string | null;
    isActive: boolean;
    releasedAt: Date;
  }): Promise<ModelVersion> {
    return this.models.create({
      id: this.ids.uuid(),
      ...input,
      sha256: input.sha256.toLowerCase(),
    });
  }

  patchModel(id: string, input: ModelVersionPatch): Promise<ModelVersion> {
    return this.models.patch(id, {
      ...input,
      ...(input.sha256 ? { sha256: input.sha256.toLowerCase() } : {}),
    });
  }
}

function assertScore(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw badRequest('Overall score must be between 0 and 100.');
  }
}

function assertConfidence(value: number | null): void {
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1)) {
    throw badRequest('Confidence must be between 0 and 1.');
  }
}

function assertProcessingDuration(value: number | null): void {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 600_000)) {
    throw badRequest('Processing duration is invalid.');
  }
}

function assertMetrics(metrics: LocalNlpMetric[], limit: number): void {
  if (metrics.length > limit) {
    throw badRequest('Too many NLP metrics.', { limit });
  }
  const codes = new Set<string>();
  for (const metric of metrics) {
    if (codes.has(metric.code)) {
      throw badRequest('NLP metric codes must be unique.', { code: metric.code });
    }
    codes.add(metric.code);
    if (!Number.isFinite(metric.value)) {
      throw badRequest('NLP metric values must be finite.', { code: metric.code });
    }
  }
}

function assertDetailsSize(details: JsonObject, limitBytes: number): void {
  let encoded: string;
  try {
    encoded = JSON.stringify(details);
  } catch {
    throw badRequest('NLP details must be valid JSON.');
  }
  const sizeBytes = Buffer.byteLength(encoded, 'utf8');
  if (sizeBytes > limitBytes) {
    throw badRequest('NLP details exceed the configured size limit.', {
      sizeBytes,
      limitBytes,
    });
  }
}
