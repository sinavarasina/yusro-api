# YUSRO API

TypeScript backend for the YUSRO mobile application. It manages accounts, profiles, learning content, lesson audio, progress, and local NLP results.

## Architecture

- Hono and TypeScript
- PostgreSQL
- S3-compatible object storage
- Private lesson audio with validated short-lived download tickets
- Podman / Docker Compose for local development

## Local development

```bash
cp .env.example .env
make install
make up
make health
```

By default `make` uses `podman`. To use Docker instead, pass `CONTAINER_ENGINE=docker` (or set `export CONTAINER_ENGINE=docker`):

```bash
make up CONTAINER_ENGINE=docker
```

Local services:

| Service | Address |
|---|---|
| API | `http://localhost:8787` |
| PostgreSQL | `localhost:5432` |
| RustFS | `http://localhost:9000` |
| RustFS console | `http://localhost:9001` |

## Physical Android device

Start the stack with client-reachable API and S3 URLs:

```bash
make lan
make env
```

Override address detection when required:

```bash
make lan LAN_IP=192.168.1.20
```

`S3_ENDPOINT` remains internal to Compose. `S3_CLIENT_BASE_URL` must be reachable by Android because it is used to sign direct upload and download URLs. `S3_PUBLIC_BASE_URL` remains the public profile-avatar base URL.

## Common commands

```bash
make help
make quality
make audit
make logs
make down
```

`make reset` deletes local PostgreSQL and RustFS data.

## Administration and seed data

```bash
make bootstrap ADMIN_PASSWORD='replace-with-a-strong-password'

make seed \
  XLSX=/workspace/private-data/data_yusro.xlsx \
  AUDIO_ZIP=/workspace/private-data/audio.zip

make seed-apply \
  XLSX=/workspace/private-data/data_yusro.xlsx \
  AUDIO_ZIP=/workspace/private-data/audio.zip

# Register on-device model catalog:
npm run bootstrap:model
```

Seed files must be inside the repository because it is mounted at `/workspace` in the API container.

## Quality gate

```bash
make quality
make integration
make audit
```

Technical documentation is available in [`docs/`](docs/ARCHITECTURE.md). The API contract is available in [`docs/openapi.yaml`](docs/openapi.yaml).
