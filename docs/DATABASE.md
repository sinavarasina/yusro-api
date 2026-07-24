# Database

The schema is normalized to at least Third Normal Form (3NF).

## Identity and Accounts

- `app_accounts`: email addresses and password hashes.
- `profiles`: display name, phone, school, role, status, and last-seen timestamp.
- `profile_avatars`: one active profile-image metadata row per user.
- `profile_avatar_uploads`: short-lived upload reservations.
- `auth_sessions`: refresh-token sessions.

## Learning Content

- `lessons`: stable identities such as `l001m001`.
- `lesson_items`: items unique by `(lesson_code, exercise_code)`.
- `audio_assets`: lesson-audio metadata.
- `lesson_audio_uploads`: administrator upload reservations.
- `content_events`: revisions for incremental cache synchronization.

## Learning and Assessment

- `user_lesson_progress`: primary key `(user_id, lesson_code)`.
- `model_versions`: approved on-device NLP models.
- `assessment_sessions`: short-lived sessions, nonce hashes, and idempotency hashes.
- `assessment_results`: primary scores and execution metadata.
- `assessment_metrics`: one row per normalized metric.
- `assessment_payloads`: diagnostic JSON that is not part of the relational core.

## Cleanup

Daily maintenance removes expired assessment sessions, abandoned lesson-audio and profile-image reservations, orphaned storage objects, processed deletion-outbox records, expired authentication sessions, stale rate-limit records, old synchronization events, and old audit logs. Completed assessment results are not deleted automatically.
