# Contributing

## Before opening a change

```bash
make install
make quality
make audit
```

## Design rules

- Domain and application layers must not import framework or database adapters.
- Routes handle validation, authorization, and HTTP mapping.
- Business rules belong in application services.
- SQL belongs in repositories or migrations.
- Persistent lesson identities use stable codes.
- API changes that affect mobile clients update `docs/API.md` and the cache contract.
- Bug fixes include regression coverage.
- Prefer platform APIs and existing dependencies.
