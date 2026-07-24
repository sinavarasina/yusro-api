# Android Cache Synchronization

Use Room or SQLDelight as the UI source of truth.

1. Initial installation: call `GET /v1/content/snapshot`.
2. Store lessons, items, audio metadata, and the revision in one transaction.
3. Refresh: call `GET /v1/content/changes?after=<revision>`.
4. When `resetRequired=true`, fetch a new snapshot.
5. Cache audio with the key `assetId + version`.
6. When the API returns `available=false`, display **Audio is not available yet**.
7. Place offline progress changes in a local outbox and resend them idempotently.

Do not treat the existence of a cached file as permanent proof that the audio is still available through the API.
