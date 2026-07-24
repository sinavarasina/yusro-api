# YUSRO API

TypeScript backend for the YUSRO mobile application. The API manages accounts, administrator roles, profiles, learning content, lesson audio, progress, and synchronization of NLP results.

## Architecture

- **Hono + TypeScript**: API runtime for Vercel, Node.js, or Podman.
- **PostgreSQL**: accounts, profiles, content, progress, NLP model metadata, scores, and metrics.
- **S3-compatible storage**: lesson audio and optional profile images in separate buckets.
- **Android/iOS**: records audio and runs NLP locally, then submits JSON results.

## Local Development

```bash
cp .env.example .env
npm install
npm run quality
npm run dev:up
```

Services:

- API: `http://localhost:8787`
- PostgreSQL: `localhost:5432`
- MinIO S3: `http://localhost:9000`
- MinIO Console: `http://localhost:9001`

Bootstrap an administrator and seed content:

```bash
npm run admin:bootstrap
npm run seed:yusro -- --xlsx "/path/data_yusro.xlsx" --audio-zip "/path/audio.zip" --apply
```

## On-Device NLP Flow

```text
The app requests an assessment session
→ the server returns a single-use nonce
→ the app records and processes audio locally
→ the app submits scores, metrics, and diagnostic JSON
→ the server stores the result as client_reported
```

## Quality Gate

```bash
npm run quality
npm run test:integration
npm run audit
```

Concise technical documentation is available in [`docs/`](docs/ARCHITECTURE.md). The complete API contract is available in [`docs/openapi.yaml`](docs/openapi.yaml).

## Local network development

Start the stack for an Android device on the same network:

```bash
npm run dev:lan -- --build -d
```

`dev:lan` detects the laptop IPv4 address and generates a temporary Compose override with
concrete API and MinIO public URLs. Set `LAN_IP` manually when auto-detection chooses the
wrong interface:

```bash
LAN_IP=192.168.1.20 npm run dev:lan -- --build -d
```

Arguments after `--` are forwarded unchanged to `podman compose up`.

Bootstrap and migration commands validate only the environment values they use. They do not
fail because of unrelated HTTP or S3 public URL settings.

Bootstrap the first administrator after the containers are healthy:

```bash
podman compose -f compose.dev.yml exec \
  -e BOOTSTRAP_ADMIN_EMAIL=admin@yusro.local \
  -e BOOTSTRAP_ADMIN_PASSWORD='replace-with-a-strong-password' \
  -e BOOTSTRAP_ADMIN_NAME='Yusro Administrator' \
  api npm run admin:bootstrap
```


### Client-reachable uploads

`S3_ENDPOINT` is used by the API inside its network. `S3_UPLOAD_BASE_URL` is used only when signing direct client uploads and must be reachable from the Android device.
