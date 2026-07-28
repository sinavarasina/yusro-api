# Deployment

## Local Development

```bash
npm install
npm run quality
podman compose -f compose.dev.yml up -d --build
```

The first `npm install` creates `package-lock.json`. Commit the lockfile before the first production deployment.

## Supabase and Vercel

1. Create the Supabase PostgreSQL database and run `npm run db:migrate` with the transaction-pooler URL.
2. Create a private `lesson-audio` bucket.
3. Create an S3 access key dedicated to the backend.
4. Set `S3_PUBLIC_BASE_URL` to the public profile-avatar object base URL, for example `https://<project>.supabase.co/storage/v1/object/public`.
5. Set `S3_CLIENT_BASE_URL` to the S3 endpoint reachable by clients receiving presigned upload and download URLs. It may equal `S3_ENDPOINT` in production.
6. Configure the variables from `.env.example` in Vercel.
7. Deploy the repository without `.env` files or credentials.
8. Run administrator bootstrap and content seeding from a trusted machine.
9. Ensure the `/internal/maintenance` cron job is active.

## Required Before Production

```bash
npm ci
npm run quality
npm run audit
npm run test:integration
```

Use random secrets of at least 32 characters. Rotate every secret that has appeared in logs or Git history.
