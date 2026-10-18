# Verification

The archive passed the following checks:

- strict internal TypeScript checks;
- production and integration transpilation;
- **51** unit and contract tests;
- application coverage: **87.87% lines**, **77.21% branches**, and **78.46% functions**;
- JSON, Compose YAML, CI YAML, and OpenAPI parsing;
- 27 OpenAPI paths with no missing schema references;
- no worker route, recording-upload route, or recording bucket;
- scores restricted to `0–100`, normalized metrics, and nonce/idempotency-protected submissions;
- Podman Compose limited to the API, PostgreSQL, and RustFS for lesson audio.

The npm registry returned HTTP 503 in the archive-generation environment. Therefore, the following checks remain mandatory after dependencies can be installed:

```bash
npm install
npm run quality
npm run test:integration
npm run audit
```

The first `npm install` creates `package-lock.json`. Commit it before production deployment, then use `npm ci` in subsequent CI and deployment runs.

## Migration transaction safety

Migration files contain schema statements only and do not issue `BEGIN`, `COMMIT`, or `ROLLBACK` directly. The TypeScript migration runner executes each pending file through `sql.begin`, records it in `schema_migrations` in the same transaction, and obtains a PostgreSQL transaction-level advisory lock to prevent concurrent deploys from applying the same migration twice.
