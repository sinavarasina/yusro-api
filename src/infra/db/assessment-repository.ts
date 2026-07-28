import { conflict, notFound } from '../../domain/errors.js';
import type {
  AssessmentRepository,
  CompleteAssessmentOutcome,
  ModelVersionPatch,
  ModelVersionRepository,
  ModelVersionWrite,
} from '../../domain/ports.js';
import type {
  AssessmentDetail,
  AssessmentHistoryItem,
  AssessmentMetric,
  AssessmentResult,
  AssessmentSession,
  AssessmentStatus,
  AssessmentTrustLevel,
  DevicePlatform,
  JsonObject,
  ModelVersion,
} from '../../domain/models.js';
import type { Database } from './client.js';

type ModelRow = ModelVersion;

type SessionLockRow = {
  status: AssessmentStatus;
  expiresAt: Date;
  nonceHash: string;
  idempotencyKeyHash: string | null;
};

type DetailRow = {
  sessionId: string;
  userId: string;
  lessonItemId: string;
  sessionModelVersionId: string;
  appVersion: string;
  sessionStatus: AssessmentStatus;
  expiresAt: Date;
  completedAt: Date | null;
  sessionCreatedAt: Date;
  sessionUpdatedAt: Date;
  modelId: string;
  modelVersion: string;
  modelSha256: string;
  modelPlatform: DevicePlatform;
  minimumAppVersion: string | null;
  modelIsActive: boolean;
  releasedAt: Date;
  modelCreatedAt: Date;
  modelUpdatedAt: Date;
  resultId: string | null;
  resultSessionId: string | null;
  overallScore: string | number | null;
  confidence: string | number | null;
  processingDurationMs: number | null;
  audioSha256: string | null;
  trustLevel: AssessmentTrustLevel | null;
  submittedAt: Date | null;
  details: JsonObject | null;
};


type HistoryRow = Omit<AssessmentHistoryItem, 'overallScore' | 'confidence'> & {
  overallScore: string | number;
  confidence: string | number | null;
};

type MetricRow = {
  resultId: string;
  code: string;
  value: string | number;
  unit: string | null;
};

export class PostgresModelVersionRepository implements ModelVersionRepository {
  constructor(private readonly sql: Database) {}

  async findActive(input: {
    version: string;
    sha256: string;
    platform: DevicePlatform;
  }): Promise<ModelVersion | null> {
    const rows = await this.sql<ModelRow[]>`
      select id, version, sha256, platform, minimum_app_version, is_active,
             released_at, created_at, updated_at
      from public.model_versions
      where version = ${input.version}
        and sha256 = ${input.sha256}
        and platform = ${input.platform}::public.device_platform
        and is_active = true
      limit 1
    `;
    return rows[0] ?? null;
  }

  list(includeInactive: boolean): Promise<ModelVersion[]> {
    return this.sql<ModelRow[]>`
      select id, version, sha256, platform, minimum_app_version, is_active,
             released_at, created_at, updated_at
      from public.model_versions
      where ${includeInactive} or is_active = true
      order by released_at desc, version, platform
    `;
  }

  async create(input: ModelVersionWrite): Promise<ModelVersion> {
    const rows = await this.sql<ModelRow[]>`
      insert into public.model_versions (
        id, version, sha256, platform, minimum_app_version, is_active, released_at
      ) values (
        ${input.id}::uuid, ${input.version}, ${input.sha256},
        ${input.platform}::public.device_platform, ${input.minimumAppVersion},
        ${input.isActive}, ${input.releasedAt}
      )
      returning id, version, sha256, platform, minimum_app_version, is_active,
                released_at, created_at, updated_at
    `;
    const model = rows[0];
    if (!model) throw notFound('Model version could not be saved.');
    return model;
  }

  async patch(id: string, input: ModelVersionPatch): Promise<ModelVersion> {
    const existingRows = await this.sql<ModelRow[]>`
      select id, version, sha256, platform, minimum_app_version, is_active,
             released_at, created_at, updated_at
      from public.model_versions
      where id = ${id}::uuid
      limit 1
    `;
    const existing = existingRows[0];
    if (!existing) throw notFound('Model version was not found.');

    const rows = await this.sql<ModelRow[]>`
      update public.model_versions
      set sha256 = ${input.sha256 ?? existing.sha256},
          minimum_app_version = ${
            input.minimumAppVersion === undefined
              ? existing.minimumAppVersion
              : input.minimumAppVersion
          },
          is_active = ${input.isActive ?? existing.isActive},
          released_at = ${input.releasedAt ?? existing.releasedAt}
      where id = ${id}::uuid
      returning id, version, sha256, platform, minimum_app_version, is_active,
                released_at, created_at, updated_at
    `;
    const model = rows[0];
    if (!model) throw notFound('Model version could not be updated.');
    return model;
  }
}

export class PostgresAssessmentRepository implements AssessmentRepository {
  constructor(private readonly sql: Database) {}

  async createSession(input: {
    id: string;
    userId: string;
    lessonItemId: string;
    modelVersionId: string;
    appVersion: string;
    nonceHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<AssessmentSession> {
    const rows = await this.sql<AssessmentSession[]>`
      insert into public.assessment_sessions (
        id, user_id, lesson_item_id, model_version_id, app_version,
        nonce_hash, status, expires_at, created_at, updated_at
      ) values (
        ${input.id}::uuid, ${input.userId}::uuid, ${input.lessonItemId}::uuid,
        ${input.modelVersionId}::uuid, ${input.appVersion}, ${input.nonceHash},
        'pending', ${input.expiresAt}, ${input.now}, ${input.now}
      )
      returning id, user_id, lesson_item_id, model_version_id, app_version,
                status, expires_at, completed_at, created_at, updated_at
    `;
    const session = rows[0];
    if (!session) throw notFound('Assessment session could not be created.');
    return session;
  }

  async complete(input: {
    sessionId: string;
    userId: string;
    nonceHash: string;
    idempotencyKeyHash: string;
    result: AssessmentResult;
    metrics: { code: string; value: number; unit: string | null }[];
    details: JsonObject;
    now: Date;
  }): Promise<CompleteAssessmentOutcome> {
    return this.sql.begin(async (tx) => {
      const rows = await tx<SessionLockRow[]>`
        select status, expires_at, nonce_hash, idempotency_key_hash
        from public.assessment_sessions
        where id = ${input.sessionId}::uuid and user_id = ${input.userId}::uuid
        for update
      `;
      const session = rows[0];
      if (!session) return { kind: 'not_found' };

      if (session.status === 'completed') {
        return session.idempotencyKeyHash === input.idempotencyKeyHash
          ? { kind: 'replayed' }
          : { kind: 'idempotency_conflict' };
      }
      if (session.status === 'expired' || session.expiresAt <= input.now) {
        await tx`
          update public.assessment_sessions
          set status = 'expired', updated_at = ${input.now}
          where id = ${input.sessionId}::uuid
        `;
        return { kind: 'expired' };
      }
      if (session.nonceHash !== input.nonceHash) return { kind: 'invalid_nonce' };

      await tx`
        insert into public.assessment_results (
          id, session_id, overall_score, confidence, processing_duration_ms,
          audio_sha256, trust_level, submitted_at
        ) values (
          ${input.result.id}::uuid, ${input.sessionId}::uuid,
          ${input.result.overallScore}, ${input.result.confidence},
          ${input.result.processingDurationMs}, ${input.result.audioSha256},
          ${input.result.trustLevel}::public.assessment_trust_level,
          ${input.result.submittedAt}
        )
      `;

      if (input.metrics.length > 0) {
        await tx`
          insert into public.assessment_metrics (result_id, metric_code, metric_value, unit)
          select ${input.result.id}::uuid, metric.code, metric.value, metric.unit
          from jsonb_to_recordset(${tx.json(input.metrics)}::jsonb)
            as metric(code text, value numeric, unit text)
        `;
      }

      await tx`
        insert into public.assessment_payloads (result_id, details, created_at)
        values (${input.result.id}::uuid, ${tx.json(input.details)}, ${input.now})
      `;

      const updated = await tx<{ id: string }[]>`
        update public.assessment_sessions
        set status = 'completed', completed_at = ${input.now},
            idempotency_key_hash = ${input.idempotencyKeyHash}, updated_at = ${input.now}
        where id = ${input.sessionId}::uuid and status = 'pending'
        returning id
      `;
      if (!updated[0]) throw conflict('Assessment session changed during submission.');
      return { kind: 'completed' };
    });
  }


  async listCompletedForUser(userId: string, limit: number): Promise<AssessmentHistoryItem[]> {
    const rows = await this.sql<HistoryRow[]>`
      select
        s.id as session_id,
        s.lesson_item_id,
        i.lesson_code,
        i.exercise_code,
        i.transcription as reference_text,
        r.overall_score,
        r.confidence,
        m.version as model_version,
        r.submitted_at,
        p.details -> 'readingAssessment' as analysis
      from public.assessment_sessions s
      join public.assessment_results r on r.session_id = s.id
      join public.lesson_items i on i.id = s.lesson_item_id
      join public.model_versions m on m.id = s.model_version_id
      left join public.assessment_payloads p on p.result_id = r.id
      where s.user_id = ${userId}::uuid
        and s.status = 'completed'
        and i.deleted_at is null
      order by r.submitted_at desc
      limit ${limit}
    `;
    return rows.map((row) => ({
      ...row,
      overallScore: Number(row.overallScore),
      confidence: row.confidence === null ? null : Number(row.confidence),
    }));
  }

  async getForUser(sessionId: string, userId: string): Promise<AssessmentDetail | null> {
    const rows = await this.sql<DetailRow[]>`
      select
        s.id as session_id, s.user_id, s.lesson_item_id,
        s.model_version_id as session_model_version_id, s.app_version,
        s.status as session_status, s.expires_at, s.completed_at,
        s.created_at as session_created_at, s.updated_at as session_updated_at,
        m.id as model_id, m.version as model_version, m.sha256 as model_sha256,
        m.platform as model_platform, m.minimum_app_version, m.is_active as model_is_active,
        m.released_at, m.created_at as model_created_at, m.updated_at as model_updated_at,
        r.id as result_id, r.session_id as result_session_id, r.overall_score,
        r.confidence, r.processing_duration_ms, r.audio_sha256, r.trust_level,
        r.submitted_at, p.details
      from public.assessment_sessions s
      join public.model_versions m on m.id = s.model_version_id
      left join public.assessment_results r on r.session_id = s.id
      left join public.assessment_payloads p on p.result_id = r.id
      where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid
      limit 1
    `;
    const row = rows[0];
    if (!row) return null;

    const metrics = row.resultId
      ? await this.sql<MetricRow[]>`
          select result_id, metric_code as code, metric_value as value, unit
          from public.assessment_metrics
          where result_id = ${row.resultId}::uuid
          order by metric_code
        `
      : [];

    return mapDetail(row, metrics);
  }
}

function mapDetail(row: DetailRow, metricRows: MetricRow[]): AssessmentDetail {
  const session: AssessmentSession = {
    id: row.sessionId,
    userId: row.userId,
    lessonItemId: row.lessonItemId,
    modelVersionId: row.sessionModelVersionId,
    appVersion: row.appVersion,
    status: row.sessionStatus,
    expiresAt: row.expiresAt,
    completedAt: row.completedAt,
    createdAt: row.sessionCreatedAt,
    updatedAt: row.sessionUpdatedAt,
  };
  const model: ModelVersion = {
    id: row.modelId,
    version: row.modelVersion,
    sha256: row.modelSha256,
    platform: row.modelPlatform,
    minimumAppVersion: row.minimumAppVersion,
    isActive: row.modelIsActive,
    releasedAt: row.releasedAt,
    createdAt: row.modelCreatedAt,
    updatedAt: row.modelUpdatedAt,
  };
  const result: AssessmentResult | null =
    row.resultId &&
    row.resultSessionId &&
    row.overallScore !== null &&
    row.trustLevel &&
    row.submittedAt
      ? {
          id: row.resultId,
          sessionId: row.resultSessionId,
          overallScore: Number(row.overallScore),
          confidence: row.confidence === null ? null : Number(row.confidence),
          processingDurationMs: row.processingDurationMs,
          audioSha256: row.audioSha256,
          trustLevel: row.trustLevel,
          submittedAt: row.submittedAt,
        }
      : null;
  const metrics: AssessmentMetric[] = metricRows.map((metric) => ({
    resultId: metric.resultId,
    code: metric.code,
    value: Number(metric.value),
    unit: metric.unit,
  }));
  return {
    session,
    model,
    result,
    metrics,
    details: row.details ?? {},
  };
}
