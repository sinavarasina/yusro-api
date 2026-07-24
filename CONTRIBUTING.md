# Contributing

## Before Opening a Change

```bash
npm install
npm run quality
```

## Design Rules

- The domain and application layers must not import frameworks or database adapters.
- Routes handle only validation, authorization, and HTTP mapping.
- Business rules belong in application services.
- SQL belongs in repositories or migrations.
- Every persistent lesson identity must use a stable code.
- API changes that affect Android must update `docs/API.md` and the cache contract.
- Every bug fix must include a regression test.
- Do not add a dependency when platform APIs or existing dependencies are sufficient.
