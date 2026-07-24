alter table public.profiles
  add column if not exists phone text,
  add column if not exists school text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_phone_length'
  ) then
    alter table public.profiles
      add constraint profiles_phone_length check (
        phone is null or char_length(phone) between 6 and 32
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_school_length'
  ) then
    alter table public.profiles
      add constraint profiles_school_length check (
        school is null or char_length(school) between 2 and 160
      );
  end if;
end
$$;

do $$
begin
  create type public.profile_avatar_upload_status as enum ('reserved', 'finalized', 'expired');
exception
  when duplicate_object then null;
end
$$;

create table if not exists public.profile_avatars (
  id uuid primary key,
  user_id uuid not null unique references public.profiles(user_id) on delete cascade,
  bucket text not null,
  object_key text not null,
  mime_type text not null,
  size_bytes bigint not null,
  etag text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profile_avatars_object_unique unique (bucket, object_key),
  constraint profile_avatars_size_positive check (size_bytes > 0),
  constraint profile_avatars_mime_type check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp')
  )
);

create table if not exists public.profile_avatar_uploads (
  id uuid primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  bucket text not null,
  object_key text not null,
  mime_type text not null,
  expected_size_bytes bigint not null,
  status public.profile_avatar_upload_status not null default 'reserved',
  expires_at timestamptz not null,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profile_avatar_uploads_object_unique unique (bucket, object_key),
  constraint profile_avatar_uploads_size_positive check (expected_size_bytes > 0),
  constraint profile_avatar_uploads_mime_type check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp')
  ),
  constraint profile_avatar_uploads_finalized_at check (
    (status = 'finalized' and finalized_at is not null)
    or (status <> 'finalized' and finalized_at is null)
  )
);

create index if not exists profile_avatar_uploads_expiry_idx
  on public.profile_avatar_uploads (expires_at)
  where status = 'reserved';

drop trigger if exists set_updated_at on public.profile_avatars;
create trigger set_updated_at
before update on public.profile_avatars
for each row execute function public.set_updated_at();

drop trigger if exists set_updated_at on public.profile_avatar_uploads;
create trigger set_updated_at
before update on public.profile_avatar_uploads
for each row execute function public.set_updated_at();

create or replace function public.queue_deleted_profile_avatar()
returns trigger
language plpgsql
as $$
begin
  insert into public.storage_deletion_queue (
    bucket, object_key, reason, status, available_at, created_at, updated_at
  ) values (
    old.bucket, old.object_key, 'profile_avatar_deleted', 'pending', now(), now(), now()
  )
  on conflict (bucket, object_key) do update
  set status = case
        when public.storage_deletion_queue.status = 'processing'
          then 'processing'::public.deletion_status
        else 'pending'::public.deletion_status
      end,
      reason = excluded.reason,
      available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
      completed_at = null,
      updated_at = excluded.updated_at;
  return old;
end
$$;

drop trigger if exists profile_avatar_queue_delete on public.profile_avatars;
create trigger profile_avatar_queue_delete
after delete on public.profile_avatars
for each row execute function public.queue_deleted_profile_avatar();
