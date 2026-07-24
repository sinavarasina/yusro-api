create extension if not exists pgcrypto;
create extension if not exists citext;

do $$ begin
  create type public.app_role as enum ('user', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lesson_item_type as enum ('example', 'practice');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lesson_progress_status as enum ('started', 'completed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.device_platform as enum ('android', 'ios');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assessment_status as enum ('pending', 'completed', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assessment_trust_level as enum (
    'client_reported', 'device_attested', 'server_verified'
  );
exception when duplicate_object then null; end $$;


do $$ begin
  create type public.lesson_audio_upload_status as enum ('reserved', 'finalized', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.deletion_status as enum (
    'pending', 'processing', 'completed', 'failed'
  );
exception when duplicate_object then null; end $$;

-- Authentication identity. Password hashes and sessions never leave the API.
create table if not exists public.app_accounts (
  id uuid primary key default gen_random_uuid(),
  email citext not null unique,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_accounts_email_not_blank check (length(btrim(email::text)) > 3),
  constraint app_accounts_password_hash_not_blank check (length(password_hash) >= 32)
);

-- One-to-one application profile. This keeps authentication credentials separate
-- from mutable application attributes and roles (3NF).
create table if not exists public.profiles (
  user_id uuid primary key references public.app_accounts(id) on delete cascade,
  display_name text,
  role public.app_role not null default 'user',
  disabled_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_display_name_length check (
    display_name is null or char_length(display_name) between 2 and 80
  )
);

create table if not exists public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_accounts(id) on delete cascade,
  refresh_token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint auth_sessions_expiry_valid check (expires_at > created_at)
);

create table if not exists public.lessons (
  code text primary key,
  step smallint not null,
  material_number smallint not null,
  title text not null,
  subtitle text,
  description text,
  previous_lesson_code text references public.lessons(code)
    on update cascade on delete set null,
  sort_order integer not null,
  is_published boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lessons_code_format check (code ~ '^l[0-9]{3}m[0-9]{3}$'),
  constraint lessons_step_positive check (step between 1 and 999),
  constraint lessons_material_positive check (material_number between 1 and 999),
  constraint lessons_title_not_blank check (length(btrim(title)) > 0),
  constraint lessons_step_material_unique unique (step, material_number),
  constraint lessons_sort_order_unique unique (sort_order)
);

-- Permanent lesson audio only. User recordings never leave the mobile device.
create table if not exists public.audio_assets (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  object_key text not null,
  mime_type text not null,
  size_bytes bigint not null,
  etag text,
  is_public boolean not null default true,
  created_by uuid references public.app_accounts(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint audio_assets_size_positive check (size_bytes > 0),
  constraint audio_assets_object_unique unique (bucket, object_key)
);

create table if not exists public.lesson_items (
  id uuid primary key default gen_random_uuid(),
  lesson_code text not null references public.lessons(code)
    on update cascade on delete cascade,
  exercise_code text not null,
  item_type public.lesson_item_type not null,
  transcription text not null,
  latin text,
  marker_pattern text,
  sort_order integer not null,
  is_published boolean not null default false,
  audio_asset_id uuid references public.audio_assets(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_items_exercise_code_format check (exercise_code ~ '^[cl][0-9]{3}$'),
  constraint lesson_items_transcription_not_blank check (length(btrim(transcription)) > 0),
  constraint lesson_items_identity_unique unique (lesson_code, exercise_code),
  constraint lesson_items_sort_unique unique (lesson_code, sort_order)
);


-- Short-lived reservation for direct admin uploads. This makes abandoned S3
-- objects traceable and removable without proxying the binary through the API.
create table if not exists public.lesson_audio_uploads (
  id uuid primary key,
  lesson_item_id uuid not null references public.lesson_items(id) on delete cascade,
  created_by uuid references public.app_accounts(id) on delete set null,
  bucket text not null,
  object_key text not null unique,
  mime_type text not null,
  expected_size_bytes bigint not null,
  status public.lesson_audio_upload_status not null default 'reserved',
  expires_at timestamptz not null,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_audio_uploads_size_positive check (expected_size_bytes > 0),
  constraint lesson_audio_uploads_finalized_at check (
    status <> 'finalized' or finalized_at is not null
  )
);

create table if not exists public.content_events (
  revision bigint generated always as identity primary key,
  entity_type text not null check (entity_type in ('lesson', 'lesson_item')),
  entity_id text not null,
  operation text not null check (operation in ('upsert', 'delete')),
  payload jsonb not null,
  changed_at timestamptz not null default now()
);

create table if not exists public.user_lesson_progress (
  user_id uuid not null references public.app_accounts(id) on delete cascade,
  lesson_code text not null references public.lessons(code)
    on update cascade on delete cascade,
  status public.lesson_progress_status not null default 'started',
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_code),
  constraint completed_progress_has_timestamp check (
    status <> 'completed' or completed_at is not null
  )
);

create table if not exists public.model_versions (
  id uuid primary key default gen_random_uuid(),
  version text not null,
  sha256 char(64) not null,
  platform public.device_platform not null,
  minimum_app_version text,
  is_active boolean not null default true,
  released_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint model_versions_version_not_blank check (length(btrim(version)) > 0),
  constraint model_versions_sha256_format check (sha256 ~ '^[a-f0-9]{64}$'),
  constraint model_versions_identity_unique unique (version, platform)
);

-- The server never receives user audio. A short-lived session binds one local NLP
-- result to a user, lesson item, application version, and registered model.
create table if not exists public.assessment_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_accounts(id) on delete cascade,
  lesson_item_id uuid not null references public.lesson_items(id) on delete restrict,
  model_version_id uuid not null references public.model_versions(id) on delete restrict,
  app_version text not null,
  nonce_hash char(64) not null,
  idempotency_key_hash char(64),
  status public.assessment_status not null default 'pending',
  expires_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessment_sessions_app_version_not_blank check (length(btrim(app_version)) > 0),
  constraint assessment_sessions_nonce_hash_format check (nonce_hash ~ '^[a-f0-9]{64}$'),
  constraint assessment_sessions_idempotency_hash_format check (
    idempotency_key_hash is null or idempotency_key_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint assessment_sessions_expiry_valid check (expires_at > created_at),
  constraint assessment_sessions_completion_valid check (
    (status = 'completed' and completed_at is not null and idempotency_key_hash is not null)
    or (status <> 'completed' and completed_at is null)
  )
);

create table if not exists public.assessment_results (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.assessment_sessions(id) on delete cascade,
  overall_score numeric(5,2) not null,
  confidence numeric(6,5),
  processing_duration_ms integer,
  audio_sha256 char(64),
  trust_level public.assessment_trust_level not null default 'client_reported',
  submitted_at timestamptz not null default now(),
  constraint assessment_results_score_range check (overall_score between 0 and 100),
  constraint assessment_results_confidence_range check (
    confidence is null or confidence between 0 and 1
  ),
  constraint assessment_results_duration_range check (
    processing_duration_ms is null or processing_duration_ms between 0 and 600000
  ),
  constraint assessment_results_audio_sha256_format check (
    audio_sha256 is null or audio_sha256 ~ '^[a-f0-9]{64}$'
  )
);

-- Queryable NLP measurements are normalized instead of duplicated in JSON.
create table if not exists public.assessment_metrics (
  result_id uuid not null references public.assessment_results(id) on delete cascade,
  metric_code text not null,
  metric_value numeric not null,
  unit text,
  primary key (result_id, metric_code),
  constraint assessment_metrics_code_format check (
    metric_code ~ '^[a-z][a-z0-9_.-]{0,63}$'
  ),
  constraint assessment_metrics_value_finite check (
    metric_value between -1000000 and 1000000
  )
);

-- Unstructured diagnostics are isolated from core relational fields. Payload size is
-- limited by the API and can be omitted by the client.
create table if not exists public.assessment_payloads (
  result_id uuid primary key references public.assessment_results(id) on delete cascade,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint assessment_payloads_object check (jsonb_typeof(details) = 'object')
);

-- Transactional outbox for storage deletion. External S3 deletion is retried safely.
create table if not exists public.storage_deletion_queue (
  id bigint generated always as identity primary key,
  bucket text not null,
  object_key text not null,
  reason text not null,
  status public.deletion_status not null default 'pending',
  attempts smallint not null default 0,
  available_at timestamptz not null default now(),
  locked_by text,
  lock_expires_at timestamptz,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_deletion_queue_attempts_nonnegative check (attempts >= 0),
  constraint storage_deletion_queue_object_unique unique (bucket, object_key)
);

create table if not exists public.api_rate_limits (
  key_hash text not null,
  scope text not null,
  window_started_at timestamptz not null,
  request_count integer not null default 1,
  expires_at timestamptz not null,
  primary key (key_hash, scope, window_started_at),
  constraint api_rate_limits_count_positive check (request_count > 0)
);

create table if not exists public.admin_audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.app_accounts(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists auth_sessions_user_active_idx
  on public.auth_sessions (user_id, expires_at desc)
  where revoked_at is null;
create index if not exists auth_sessions_expiry_idx on public.auth_sessions (expires_at);
create index if not exists lesson_items_lesson_order_idx
  on public.lesson_items (lesson_code, sort_order) where deleted_at is null;
create index if not exists lesson_items_audio_asset_idx
  on public.lesson_items (audio_asset_id)
  where audio_asset_id is not null and deleted_at is null;
create index if not exists lesson_audio_uploads_expiry_idx
  on public.lesson_audio_uploads (expires_at) where status = 'reserved';
create index if not exists content_events_revision_idx on public.content_events (revision);
create index if not exists content_events_changed_at_idx on public.content_events (changed_at);
create index if not exists user_progress_user_updated_idx
  on public.user_lesson_progress (user_id, updated_at desc);
create index if not exists model_versions_active_idx
  on public.model_versions (platform, version) where is_active = true;
create index if not exists assessment_sessions_user_created_idx
  on public.assessment_sessions (user_id, created_at desc);
create index if not exists assessment_sessions_expiry_idx
  on public.assessment_sessions (expires_at) where status = 'pending';
create index if not exists assessment_results_submitted_idx
  on public.assessment_results (submitted_at desc);
create index if not exists storage_deletion_queue_claim_idx
  on public.storage_deletion_queue (status, available_at, lock_expires_at)
  where status in ('pending', 'failed', 'processing');
create index if not exists audio_assets_created_idx
  on public.audio_assets (created_at) where deleted_at is null;
create index if not exists api_rate_limits_expiry_idx on public.api_rate_limits (expires_at);
create index if not exists admin_audit_logs_created_idx on public.admin_audit_logs (created_at);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.install_updated_at_trigger(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('drop trigger if exists set_updated_at on %s', p_table);
  execute format(
    'create trigger set_updated_at before update on %s for each row execute function public.set_updated_at()',
    p_table
  );
end;
$$;

select public.install_updated_at_trigger('public.app_accounts');
select public.install_updated_at_trigger('public.profiles');
select public.install_updated_at_trigger('public.lessons');
select public.install_updated_at_trigger('public.lesson_items');
select public.install_updated_at_trigger('public.lesson_audio_uploads');
select public.install_updated_at_trigger('public.model_versions');
select public.install_updated_at_trigger('public.assessment_sessions');
select public.install_updated_at_trigger('public.storage_deletion_queue');
drop function public.install_updated_at_trigger(regclass);

create or replace function public.build_lesson_item_event_payload(
  p_item public.lesson_items,
  p_visible boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  audio_payload jsonb;
begin
  if not p_visible then
    return jsonb_build_object(
      'id', p_item.id,
      'lessonCode', p_item.lesson_code,
      'deletedAt', coalesce(p_item.deleted_at, now())
    );
  end if;

  if p_item.audio_asset_id is not null then
    select jsonb_build_object(
      'available', true,
      'assetId', a.id,
      'url', '/v1/content/audio/' || a.id::text,
      'version', coalesce(a.etag, a.id::text),
      'mimeType', a.mime_type,
      'sizeBytes', a.size_bytes
    ) into audio_payload
    from public.audio_assets a
    where a.id = p_item.audio_asset_id and a.deleted_at is null;
  end if;

  if audio_payload is null then
    audio_payload := jsonb_build_object(
      'available', false,
      'reason', 'AUDIO_NOT_AVAILABLE'
    );
  end if;

  return jsonb_build_object(
    'id', p_item.id,
    'lessonCode', p_item.lesson_code,
    'exerciseCode', p_item.exercise_code,
    'itemType', p_item.item_type,
    'transcription', p_item.transcription,
    'latin', p_item.latin,
    'markerPattern', p_item.marker_pattern,
    'sortOrder', p_item.sort_order,
    'isPublished', p_item.is_published,
    'audio', audio_payload,
    'deletedAt', p_item.deleted_at,
    'updatedAt', p_item.updated_at
  );
end;
$$;

create or replace function public.emit_lesson_item_event()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent_visible boolean;
  item_visible boolean;
begin
  select l.is_published and l.deleted_at is null
  into parent_visible
  from public.lessons l
  where l.code = new.lesson_code;

  item_visible := coalesce(parent_visible, false)
    and new.is_published
    and new.deleted_at is null;

  insert into public.content_events (entity_type, entity_id, operation, payload)
  values (
    'lesson_item',
    new.id::text,
    case when item_visible then 'upsert' else 'delete' end,
    public.build_lesson_item_event_payload(new, item_visible)
  );
  return new;
end;
$$;

drop trigger if exists lesson_items_emit_event on public.lesson_items;
create trigger lesson_items_emit_event
after insert or update on public.lesson_items
for each row execute function public.emit_lesson_item_event();

create or replace function public.emit_lesson_event()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  lesson_visible boolean;
  old_visible boolean;
  item_record public.lesson_items;
begin
  lesson_visible := new.is_published and new.deleted_at is null;
  old_visible := case
    when tg_op = 'INSERT' then false
    else old.is_published and old.deleted_at is null
  end;

  insert into public.content_events (entity_type, entity_id, operation, payload)
  values (
    'lesson',
    new.code,
    case when lesson_visible then 'upsert' else 'delete' end,
    case
      when lesson_visible then jsonb_build_object(
        'code', new.code,
        'step', new.step,
        'materialNumber', new.material_number,
        'title', new.title,
        'subtitle', new.subtitle,
        'description', new.description,
        'previousLessonCode', new.previous_lesson_code,
        'sortOrder', new.sort_order,
        'isPublished', new.is_published,
        'deletedAt', new.deleted_at,
        'updatedAt', new.updated_at
      )
      else jsonb_build_object('code', new.code, 'deletedAt', coalesce(new.deleted_at, now()))
    end
  );

  if old_visible is distinct from lesson_visible then
    for item_record in
      select i.* from public.lesson_items i where i.lesson_code = new.code
    loop
      insert into public.content_events (entity_type, entity_id, operation, payload)
      values (
        'lesson_item',
        item_record.id::text,
        case
          when lesson_visible and item_record.is_published and item_record.deleted_at is null
          then 'upsert'
          else 'delete'
        end,
        public.build_lesson_item_event_payload(
          item_record,
          lesson_visible and item_record.is_published and item_record.deleted_at is null
        )
      );
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists lessons_emit_event on public.lessons;
create trigger lessons_emit_event
after insert or update on public.lessons
for each row execute function public.emit_lesson_event();

-- API is the only trust boundary. The database is not exposed directly to clients.
revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;
revoke execute on all functions in schema public from public;
