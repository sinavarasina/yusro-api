# Architecture

```text
Mobile App
  ├─ REST JSON ───────────────► Hono API / Vercel
  │                              ├─ PostgreSQL
  │                              └─ S3 lesson-audio + profile-avatars
  └─ local recording + on-device NLP
```

## System Boundaries

- Mobile clients do not contain PostgreSQL or S3 credentials.
- User-recording binaries remain on the device.
- The server receives only NLP result JSON.
- Administrators upload lesson-audio binaries directly to S3 through presigned URLs.
- Users upload optional profile images directly to a separate S3 bucket through presigned URLs.
- Domain and application layers do not depend on Hono, PostgreSQL, or the AWS SDK.

## Modules

- `domain`: models and ports.
- `application`: business rules.
- `infra`: PostgreSQL, authentication, token, and S3 adapters.
- `http`: middleware, validation, and routes.
- `composition.ts`: dependency wiring.

## Mobile Cache

PostgreSQL and the API are the source of truth. Mobile clients first load a snapshot, then use revision deltas for local refreshes.
