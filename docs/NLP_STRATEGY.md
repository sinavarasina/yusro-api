# On-Device NLP Strategy

The server **does not run the model and does not receive user audio**.

## Flow

1. The app calls `POST /v1/assessments/sessions`.
2. The API validates the lesson item and active model version.
3. The API returns a `sessionId`, nonce, and expiration time.
4. The app runs NLP locally.
5. The app calls `POST /v1/assessments/{id}/result` with an `Idempotency-Key`.
6. The API stores the score, normalized metrics, and diagnostic JSON.

## Trust Model

Initial results use `trustLevel=client_reported`. This is appropriate for self-directed learning, but it is not sufficient evidence for certification, prizes, or an official leaderboard. Device attestation can be added later without changing the core assessment tables.

## Privacy

- Recordings are retained temporarily by the app according to its local policy.
- The API may receive an optional audio hash, but never the audio binary.
- Every accepted model must be registered by `version + sha256 + platform`.
