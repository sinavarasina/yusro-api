import { Hono } from 'hono';
import { z } from 'zod';
import type { AssessmentService } from '../../application/assessment-service.js';
import type { AuthService } from '../../application/auth-service.js';
import { requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseJson, parseValue } from '../validation.js';

const uuid = z.uuid();
const sha256 = z.string().regex(/^[a-fA-F0-9]{64}$/);
const version = z.string().trim().min(1).max(120);

const createSessionSchema = z.object({
  lessonItemId: z.uuid(),
  modelVersion: version,
  modelSha256: sha256,
  platform: z.enum(['android', 'ios']),
  appVersion: z.string().trim().min(1).max(64),
});

const metricSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/),
  value: z.number().finite().min(-1_000_000).max(1_000_000),
  unit: z.string().trim().min(1).max(32).nullable().default(null),
});

type MetricInput = { code: string; value: number; unit: string | null };

const alignmentStatusSchema = z.enum([
  'correct',
  'diacritic_mismatch',
  'substitution',
  'omission',
  'insertion',
]);

const characterAssessmentSchema = z
  .object({
    referenceStart: z.number().int().min(0).max(4096),
    referenceEnd: z.number().int().min(0).max(4096),
    expected: z.string().max(16),
    observed: z.string().max(16).nullable().default(null),
    status: alignmentStatusSchema,
    score: z.number().finite().min(0).max(100),
  })
  .refine((value) => value.referenceEnd >= value.referenceStart, {
    message: 'Character reference range is invalid.',
  });

const wordAssessmentSchema = z
  .object({
    referenceStart: z.number().int().min(0).max(4096),
    referenceEnd: z.number().int().min(0).max(4096),
    expected: z.string().max(256),
    observed: z.string().max(256).nullable().default(null),
    status: alignmentStatusSchema,
    score: z.number().finite().min(0).max(100),
  })
  .refine((value) => value.referenceEnd >= value.referenceStart, {
    message: 'Word reference range is invalid.',
  });

const assessmentAnalysisSchema = z.object({
  schemaVersion: z.literal(1),
  scoringVersion: z.string().trim().min(1).max(64),
  referenceText: z.string().min(1).max(4096),
  recognizedText: z.string().max(4096),
  characterScore: z.number().finite().min(0).max(100),
  wordScore: z.number().finite().min(0).max(100),
  characters: z.array(characterAssessmentSchema).max(1024),
  words: z.array(wordAssessmentSchema).max(256),
});

const resultSchema = z.object({
  nonce: z.string().min(32).max(256),
  overallScore: z.number().finite().min(0).max(100),
  confidence: z.number().finite().min(0).max(1).nullable().default(null),
  processingDurationMs: z.number().int().min(0).max(600_000).nullable().default(null),
  audioSha256: sha256.nullable().default(null),
  metrics: z
    .array(metricSchema)
    .max(50)
    .default([])
    .refine(
      (metrics: MetricInput[]) =>
        new Set(metrics.map((metric: MetricInput) => metric.code)).size === metrics.length,
      'Metric codes must be unique.',
    ),
  details: z.record(z.string(), z.json()).default({}),
  analysis: assessmentAnalysisSchema.nullable().default(null),
});

const idempotencyKey = z.string().trim().min(8).max(128);

export function createAssessmentRoutes(
  auth: AuthService,
  assessments: AssessmentService,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.use('*', requireAuth(auth));

  routes.post('/sessions', async (c) => {
    const input = await parseJson(c, createSessionSchema);
    return ok(c, await assessments.createSession({ actor: c.get('actor'), ...input }), 201);
  });

  routes.post('/:sessionId/result', async (c) => {
    const input = await parseJson(c, resultSchema);
    const key = parseValue(
      c.req.header('idempotency-key') ?? '',
      idempotencyKey,
      'Idempotency-Key header',
    );
    return ok(
      c,
      await assessments.submitResult({
        actor: c.get('actor'),
        sessionId: parseValue(c.req.param('sessionId'), uuid, 'Assessment session ID'),
        idempotencyKey: key,
        ...input,
      }),
    );
  });

  routes.get('/:sessionId', async (c) =>
    ok(
      c,
      await assessments.getResult(
        c.get('actor'),
        parseValue(c.req.param('sessionId'), uuid, 'Assessment session ID'),
      ),
    ),
  );

  return routes;
}
