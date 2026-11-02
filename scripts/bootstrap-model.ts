import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { loadDatabaseConfig } from '../src/config/env.js';
import { createDatabase } from '../src/infra/db/client.js';

type ModelCatalog = {
  schemaVersion: number;
  defaultModelVersion?: string;
  models: ModelCatalogEntry[];
};

type ModelCatalogEntry = {
  schemaVersion: number;
  displayName: string;
  modelVersion: string;
  runtime: string;
  format: string;
  quantization?: string;
  assetPath: string;
  sizeBytes: number;
  sha256: string;
  sourceFile?: string;
  platforms?: string[];
};

const catalogPath = process.env.MODEL_CATALOG ?? '/workspace/model-catalog.json';
const platform = (process.env.MODEL_PLATFORM ?? 'android').trim().toLowerCase();
const minimumAppVersion = process.env.MODEL_MIN_APP_VERSION?.trim() || null;
const isActive = parseBoolean(process.env.MODEL_ACTIVE ?? 'true');

if (platform !== 'android' && platform !== 'ios') {
  throw new Error('MODEL_PLATFORM must be android or ios.');
}

const catalog = await readCatalog(catalogPath);
const modelsToRegister = selectModels(catalog, platform, process.env.MODEL_VERSION);

const config = loadDatabaseConfig();
const sql = createDatabase(config.databaseUrl, config.databaseSsl);

try {
  const registeredModels = [];
  for (const model of modelsToRegister) {
    const rows = await sql<
      {
        id: string;
        version: string;
        sha256: string;
        platform: string;
        isActive: boolean;
      }[]
    >`
      insert into public.model_versions (
        version,
        sha256,
        platform,
        minimum_app_version,
        is_active,
        released_at
      ) values (
        ${model.modelVersion},
        ${model.sha256.toLowerCase()},
        ${platform}::public.device_platform,
        ${minimumAppVersion},
        ${isActive},
        now()
      )
      on conflict (version, platform) do update set
        sha256 = excluded.sha256,
        minimum_app_version = excluded.minimum_app_version,
        is_active = excluded.is_active,
        released_at = excluded.released_at,
        updated_at = now()
      returning id, version, sha256, platform, is_active as "isActive"
    `;

    const registered = rows[0];
    if (!registered)
      throw new Error(`Model version ${model.modelVersion} could not be registered.`);

    registeredModels.push({
      catalog: catalogPath,
      displayName: model.displayName,
      version: registered.version,
      sha256: registered.sha256,
      platform: registered.platform,
      isActive: registered.isActive,
      runtime: model.runtime,
      format: model.format,
      quantization: model.quantization ?? null,
      assetPath: model.assetPath,
      sizeBytes: model.sizeBytes,
    });
  }

  console.log(JSON.stringify(registeredModels, null, 2));
} finally {
  await sql.end({ timeout: 5 });
}

async function readCatalog(path: string): Promise<ModelCatalog> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read model catalog "${path}": ${String(error)}`);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in model catalog "${path}": ${String(error)}`);
  }

  if (!isRecord(value)) throw new Error('Model catalog must be a JSON object.');
  if (value.schemaVersion !== 1) {
    throw new Error(`Unsupported model catalog schemaVersion: ${String(value.schemaVersion)}`);
  }
  if (!Array.isArray(value.models) || value.models.length === 0) {
    throw new Error('Model catalog must contain at least one model.');
  }

  return value as unknown as ModelCatalog;
}

function selectModels(
  catalog: ModelCatalog,
  requestedPlatform: string,
  specificVersion?: string,
): ModelCatalogEntry[] {
  const candidates = catalog.models.filter((entry) => {
    if (!isRecord(entry) || entry.schemaVersion !== 1) return false;
    if (!entry.platforms) return true;
    return (
      Array.isArray(entry.platforms) &&
      entry.platforms
        .map(String)
        .map((value) => value.toLowerCase())
        .includes(requestedPlatform)
    );
  });

  if (candidates.length === 0) {
    throw new Error(`No models found in catalog for platform "${requestedPlatform}".`);
  }

  const selected = specificVersion
    ? candidates.filter((entry) => entry.modelVersion === specificVersion)
    : candidates;

  if (selected.length === 0) {
    throw new Error(
      `Model version "${specificVersion}" not found in catalog for platform "${requestedPlatform}".`,
    );
  }

  for (const model of selected) {
    if (!/^[a-f0-9]{64}$/i.test(model.sha256)) {
      throw new Error(`Invalid SHA-256 for model "${model.modelVersion}".`);
    }
  }

  return selected;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseBoolean(value: string): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('MODEL_ACTIVE must be true or false.');
}
