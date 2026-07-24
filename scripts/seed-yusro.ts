import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import AdmZip from 'adm-zip';
import ExcelJS, { type CellValue } from 'exceljs';
import { loadSeedConfig } from '../src/config/env.js';
import { createDatabase } from '../src/infra/db/client.js';

type SourceRow = {
  excelRow: number;
  transcription: string;
  lessonCode: string;
  exerciseCode: string;
  markerPattern: string | null;
};

type AudioEntry = {
  key: string;
  lessonCode: string;
  exerciseCode: string;
  objectKey: string;
  data: Buffer;
  sha256: string;
};

const KNOWN_CORRECTIONS = new Map([['l001m009|l026|ءَ وَ', 'l027']]);

const args = parseArgs(process.argv.slice(2));
if (!args.xlsx || !args.audioZip) {
  throw new Error(
    'Usage: npm run seed:yusro -- --xlsx /path/data.xlsx --audio-zip /path/audio.zip [--apply] [--prune]',
  );
}

const rows = await readRows(args.xlsx);
const audioEntries = readAudio(args.audioZip);
const seed = buildSeed(rows, audioEntries);
await mkdir('seed-output', { recursive: true });
await Promise.all([
  writeFile('seed-output/lessons.json', JSON.stringify(seed.lessons, null, 2)),
  writeFile('seed-output/lesson-items.json', JSON.stringify(seed.items, null, 2)),
  writeFile('seed-output/validation-report.json', JSON.stringify(seed.report, null, 2)),
]);

console.log(JSON.stringify(seed.report, null, 2));
if (!seed.report.valid) process.exitCode = 1;
if (!args.apply || !seed.report.valid) {
  console.log('Dry run complete. Add --apply after reviewing seed-output/validation-report.json.');
} else {
  await applySeed(seed.lessons, seed.items, audioEntries);
  console.log('Seed applied successfully.');
}

async function readRows(path: string): Promise<SourceRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolve(path));
  const sheet = workbook.getWorksheet('Sheet1');
  if (!sheet) throw new Error('Worksheet Sheet1 was not found.');

  const headers = [1, 2, 3, 4].map((column) => normalizeCell(sheet.getCell(1, column).value));
  const expected = ['tulisan', 'kode_pelajaran', 'kode_latihan', 'kode_materi_sebelumnya'];
  if (headers.join('|') !== expected.join('|')) {
    throw new Error(`Unexpected workbook headers: ${headers.join(', ')}`);
  }

  const rows: SourceRow[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const transcription = normalizeCell(sheet.getCell(rowNumber, 1).value);
    const lessonCode = normalizeCell(sheet.getCell(rowNumber, 2).value).toLowerCase();
    let exerciseCode = normalizeCell(sheet.getCell(rowNumber, 3).value).toLowerCase();
    const markerPattern = normalizeCell(sheet.getCell(rowNumber, 4).value) || null;
    if (!transcription && !lessonCode && !exerciseCode && !markerPattern) continue;

    const correction = KNOWN_CORRECTIONS.get(`${lessonCode}|${exerciseCode}|${transcription}`);
    if (correction) exerciseCode = correction;
    rows.push({ excelRow: rowNumber, transcription, lessonCode, exerciseCode, markerPattern });
  }
  return rows;
}

function readAudio(path: string): Map<string, AudioEntry> {
  const zip = new AdmZip(resolve(path));
  const entries = new Map<string, AudioEntry>();
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.toLowerCase().endsWith('.mp3')) continue;
    const stem = basename(entry.entryName, '.mp3').toLowerCase().trim();
    const match = /^(l\d{3}m\d{3})([cl]\d{3})$/.exec(stem);
    if (!match) throw new Error(`Unsupported MP3 filename: ${entry.entryName}`);
    if (entries.has(stem)) throw new Error(`Duplicate audio filename: ${stem}`);
    const data = entry.getData();
    const sha256 = createHash('sha256').update(data).digest('hex');
    entries.set(stem, {
      key: stem,
      lessonCode: match[1] ?? '',
      exerciseCode: match[2] ?? '',
      objectKey: `lessons/${match[1]}/${match[2]}-${sha256.slice(0, 16)}.mp3`,
      data,
      sha256,
    });
  }
  return entries;
}

function buildSeed(rows: SourceRow[], audio: Map<string, AudioEntry>) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const corrections: Array<Record<string, unknown>> = [];
  const identity = new Map<string, number>();

  for (const row of rows) {
    if (!/^l\d{3}m\d{3}$/.test(row.lessonCode)) {
      errors.push(`Excel row ${row.excelRow}: invalid lesson code ${row.lessonCode}`);
    }
    if (!/^[cl]\d{3}$/.test(row.exerciseCode)) {
      errors.push(`Excel row ${row.excelRow}: invalid exercise code ${row.exerciseCode}`);
    }
    if (!row.transcription) errors.push(`Excel row ${row.excelRow}: empty transcription`);
    const key = `${row.lessonCode}|${row.exerciseCode}`;
    identity.set(key, (identity.get(key) ?? 0) + 1);
    if (KNOWN_CORRECTIONS.has(`${row.lessonCode}|l026|${row.transcription}`)) {
      corrections.push({
        excelRow: row.excelRow,
        lessonCode: row.lessonCode,
        transcription: row.transcription,
        oldExerciseCode: 'l026',
        newExerciseCode: row.exerciseCode,
      });
    }
  }

  for (const [key, count] of identity) {
    if (count > 1) errors.push(`Duplicate lesson item identity ${key} (${count} rows)`);
  }

  const lessonCodes = [...new Set(rows.map((row) => row.lessonCode))].sort(compareLessonCode);
  const lessons = lessonCodes.map((code, index) => {
    const match = /^l(\d{3})m(\d{3})$/.exec(code);
    const step = Number(match?.[1] ?? 0);
    const materialNumber = Number(match?.[2] ?? 0);
    return {
      code,
      step,
      materialNumber,
      title: `Materi ${materialNumber}`,
      subtitle: `Langkah ${step}`,
      description: 'Pelajari bacaan Al-Qur’an secara bertahap dengan metode Yusro.',
      previousLessonCode: lessonCodes[index - 1] ?? null,
      sortOrder: index + 1,
      isPublished: true,
    };
  });

  const orderByLesson = new Map<string, number>();
  const itemKeys = new Set<string>();
  const items = rows.map((row) => {
    const sortOrder = (orderByLesson.get(row.lessonCode) ?? 0) + 1;
    orderByLesson.set(row.lessonCode, sortOrder);
    const audioKey = `${row.lessonCode}${row.exerciseCode}`;
    itemKeys.add(audioKey);
    return {
      id: randomUUID(),
      lessonCode: row.lessonCode,
      exerciseCode: row.exerciseCode,
      itemType: row.exerciseCode.startsWith('c') ? ('example' as const) : ('practice' as const),
      transcription: row.transcription,
      latin: null,
      markerPattern: row.markerPattern,
      sortOrder,
      isPublished: true,
      audioKey: audio.has(audioKey) ? audioKey : null,
    };
  });

  const unmatchedAudio = [...audio.keys()].filter((key) => !itemKeys.has(key)).sort();
  if (unmatchedAudio.length > 0) {
    errors.push(`Audio without matching lesson data: ${unmatchedAudio.join(', ')}`);
  }
  const lessonsWithoutExamples = lessons
    .filter(
      (lesson) =>
        !items.some((item) => item.lessonCode === lesson.code && item.itemType === 'example'),
    )
    .map((lesson) => lesson.code);
  if (lessonsWithoutExamples.length > 0) {
    warnings.push(
      `${lessonsWithoutExamples.length} lessons have no example rows; clients should use practice rows as the learning content.`,
    );
  }

  const missingAudio = items.filter((item) => item.audioKey === null).length;
  if (missingAudio > 0) {
    warnings.push(
      `${missingAudio} of ${items.length} items have no MP3; the API will return AUDIO_NOT_AVAILABLE.`,
    );
  }

  return {
    lessons,
    items,
    report: {
      valid: errors.length === 0,
      source: { xlsx: resolve(args.xlsx), audioZip: resolve(args.audioZip) },
      errors,
      warnings,
      corrections,
      statistics: {
        lessons: lessons.length,
        items: items.length,
        audioAvailable: items.length - missingAudio,
        audioMissing: missingAudio,
        lessonsWithoutExamples: lessonsWithoutExamples.length,
      },
      lessonsWithoutExamples,
      unmatchedAudio,
    },
  };
}

async function applySeed(
  lessons: ReturnType<typeof buildSeed>['lessons'],
  items: ReturnType<typeof buildSeed>['items'],
  audioEntries: Map<string, AudioEntry>,
): Promise<void> {
  const config = loadSeedConfig();
  const sql = createDatabase(config.databaseUrl, config.databaseSsl);
  const s3 = new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: config.s3.forcePathStyle,
    credentials: {
      accessKeyId: config.s3.accessKeyId,
      secretAccessKey: config.s3.secretAccessKey,
    },
  });

  try {
    for (const lesson of lessons) {
      await sql`
        insert into public.lessons (
          code, step, material_number, title, subtitle, description,
          previous_lesson_code, sort_order, is_published, deleted_at
        ) values (
          ${lesson.code}, ${lesson.step}, ${lesson.materialNumber}, ${lesson.title},
          ${lesson.subtitle}, ${lesson.description}, ${lesson.previousLessonCode},
          ${lesson.sortOrder}, ${lesson.isPublished}, null
        )
        on conflict (code) do update set
          step = excluded.step,
          material_number = excluded.material_number,
          title = excluded.title,
          subtitle = excluded.subtitle,
          description = excluded.description,
          previous_lesson_code = excluded.previous_lesson_code,
          sort_order = excluded.sort_order,
          is_published = excluded.is_published,
          deleted_at = null,
          updated_at = now()
      `;
    }

    for (const item of items) {
      let assetId: string | null = null;
      if (item.audioKey) {
        const audio = audioEntries.get(item.audioKey);
        if (!audio) throw new Error(`Audio vanished from manifest: ${item.audioKey}`);
        assetId = await sql.begin(async (tx) => {
          // Register the deterministic object before upload. If S3 fails, the unattached
          // asset is safely detected and removed by the periodic orphan cleanup.
          await tx`
            delete from public.storage_deletion_queue
            where bucket = ${config.s3.lessonAudioBucket}
              and object_key = ${audio.objectKey}
          `;
          const rows = await tx<{ id: string }[]>`
            insert into public.audio_assets (
              bucket, object_key, mime_type, size_bytes, etag, is_public
            ) values (
              ${config.s3.lessonAudioBucket}, ${audio.objectKey}, 'audio/mpeg',
              ${audio.data.length}, ${audio.sha256}, true
            )
            on conflict (bucket, object_key) do update set
              mime_type = excluded.mime_type,
              size_bytes = excluded.size_bytes,
              etag = excluded.etag,
              is_public = true,
              deleted_at = null
            returning id
          `;
          return rows[0]?.id ?? null;
        });

        const upload = await s3.send(
          new PutObjectCommand({
            Bucket: config.s3.lessonAudioBucket,
            Key: audio.objectKey,
            Body: audio.data,
            ContentType: 'audio/mpeg',
            Metadata: { sha256: audio.sha256 },
          }),
        );
        await sql`
          update public.audio_assets
          set etag = ${upload.ETag?.replaceAll('"', '') ?? audio.sha256}
          where id = ${assetId}::uuid
        `;
      }

      await sql`
        insert into public.lesson_items (
          id, lesson_code, exercise_code, item_type, transcription, latin,
          marker_pattern, sort_order, is_published, audio_asset_id, deleted_at
        ) values (
          ${item.id}::uuid, ${item.lessonCode}, ${item.exerciseCode},
          ${item.itemType}::public.lesson_item_type, ${item.transcription}, ${item.latin},
          ${item.markerPattern}, ${item.sortOrder}, ${item.isPublished}, ${assetId}::uuid, null
        )
        on conflict (lesson_code, exercise_code) do update set
          item_type = excluded.item_type,
          transcription = excluded.transcription,
          latin = excluded.latin,
          marker_pattern = excluded.marker_pattern,
          sort_order = excluded.sort_order,
          is_published = excluded.is_published,
          audio_asset_id = excluded.audio_asset_id,
          deleted_at = null,
          updated_at = now()
      `;
    }

    if (args.prune) {
      await pruneMissingSeedContent(sql, lessons, items);
    }
    await queueOrphanedLessonAudio(sql, config.s3.lessonAudioBucket);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function pruneMissingSeedContent(
  sql: ReturnType<typeof createDatabase>,
  lessons: ReturnType<typeof buildSeed>['lessons'],
  items: ReturnType<typeof buildSeed>['items'],
): Promise<void> {
  const lessonCodes = lessons.map((lesson) => lesson.code);
  const itemKeys = items.map((item) => `${item.lessonCode}|${item.exerciseCode}`);
  if (lessonCodes.length === 0 || itemKeys.length === 0) {
    throw new Error('Refusing to prune with an empty seed dataset.');
  }

  await sql.begin(async (tx) => {
    await tx`
      update public.lesson_items
      set deleted_at = now(), is_published = false, updated_at = now()
      where lesson_code = any(${tx.array(lessonCodes)}::text[])
        and not ((lesson_code || '|' || exercise_code) = any(${tx.array(itemKeys)}::text[]))
        and deleted_at is null
    `;
    await tx`
      update public.lessons
      set deleted_at = now(), is_published = false, updated_at = now()
      where not (code = any(${tx.array(lessonCodes)}::text[]))
        and deleted_at is null
    `;
  });
}

async function queueOrphanedLessonAudio(
  sql: ReturnType<typeof createDatabase>,
  bucket: string,
): Promise<void> {
  await sql`
    with orphaned as (
      update public.audio_assets a
      set deleted_at = now()
      where a.bucket = ${bucket}
        and a.deleted_at is null
        and not exists (
          select 1
          from public.lesson_items i
          join public.lessons l on l.code = i.lesson_code
          where i.audio_asset_id = a.id
            and i.deleted_at is null
            and l.deleted_at is null
        )
      returning a.bucket, a.object_key
    )
    insert into public.storage_deletion_queue (
      bucket, object_key, reason, status, available_at, created_at, updated_at
    )
    select bucket, object_key, 'orphaned_lesson_audio', 'pending', now(), now(), now()
    from orphaned
    on conflict (bucket, object_key) do update
    set status = case
          when public.storage_deletion_queue.status = 'processing'
          then 'processing'::public.deletion_status
          else 'pending'::public.deletion_status
        end,
        available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
        updated_at = excluded.updated_at
  `;
}

function normalizeCell(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part: { text: string }) => part.text)
        .join('')
        .trim();
    }
    if ('result' in value) return String(value.result ?? '').trim();
  }
  return String(value).trim();
}

function compareLessonCode(left: string, right: string): number {
  const a = /^l(\d{3})m(\d{3})$/.exec(left);
  const b = /^l(\d{3})m(\d{3})$/.exec(right);
  return (
    Number(a?.[1] ?? 999) - Number(b?.[1] ?? 999) || Number(a?.[2] ?? 999) - Number(b?.[2] ?? 999)
  );
}

function parseArgs(values: string[]) {
  const result: { xlsx: string; audioZip: string; apply: boolean; prune: boolean } = {
    xlsx: '',
    audioZip: '',
    apply: false,
    prune: false,
  };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === '--xlsx') result.xlsx = values[index + 1] ?? '';
    if (value === '--audio-zip') result.audioZip = values[index + 1] ?? '';
    if (value === '--apply') result.apply = true;
    if (value === '--prune') result.prune = true;
  }
  return result;
}
