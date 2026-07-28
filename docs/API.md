# API Summary

Every successful response is wrapped in `data`. Private routes require `Authorization: Bearer <token>`.

## Authentication and Accounts

- `POST /v1/auth/register`
- `POST /v1/auth/login`
- `POST /v1/auth/refresh`
- `POST /v1/auth/logout`
- `GET /v1/me`
- `PATCH /v1/me`
- `POST /v1/me/avatar/upload-url`
- `POST /v1/me/avatar/finalize`
- `DELETE /v1/me/avatar`
- `POST /v1/me/heartbeat`

## Content and Progress

- `GET /v1/content/snapshot`
- `GET /v1/content/changes`
- `GET /v1/content/audio/{assetId}/download-ticket`
- `GET /v1/me/progress`
- `PUT /v1/progress/{lessonCode}`

## On-Device NLP

- `POST /v1/assessments/sessions`
- `POST /v1/assessments/{sessionId}/result`
- `GET /v1/assessments/{sessionId}`

Result submission requires the `Idempotency-Key` header. Existing clients may omit `analysis`.
Updated Android clients submit `analysis.schemaVersion=1`, containing the reference transcript,
recognized transcript, 0–100 character/word scores, and per-character/per-word alignment ranges.
The server stores this object under `details.readingAssessment`.

## Administration

- Account CRUD: `/v1/admin/users`
- Lesson CRUD: `/v1/admin/lessons`
- Lesson-item CRUD: `/v1/admin/lesson-items`
- Audio upload: `/v1/admin/audio/upload-url` and `/v1/admin/audio/finalize`
- NLP model metadata: `/v1/admin/models`

See `openapi.yaml` for complete request and response schemas.


## Profile Images

The API stores only image metadata in PostgreSQL. The client uploads the binary directly to the `profile-avatars` S3 bucket through a short-lived presigned URL. Images are limited to 2 MB and JPEG, PNG, or WebP.

Lesson audio remains private. The authenticated download-ticket endpoint verifies the object with S3, then returns a short-lived signed URL, expiry, ETag, size, and MIME type. Audio bytes flow directly from object storage to the client.


Detailed Android request fields and status semantics are documented in [`ASSESSMENT_PAYLOAD_V1.md`](ASSESSMENT_PAYLOAD_V1.md).
