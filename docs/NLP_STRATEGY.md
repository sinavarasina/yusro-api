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


## Structured Reading Assessment

The result payload may include `analysis` with `schemaVersion=1`. It contains the
reference text, recognized text, character/word scores, and source ranges used by
the Android UI to highlight substitutions, omissions, insertions, and diacritic
mismatches. The API stores this object under `details.readingAssessment`; no audio
binary is uploaded.

This is ASR-based reading accuracy. It is not a phonetic or tajwid certification
unless a separate phoneme-level model is introduced and validated.

The default `MAX_ASSESSMENT_DETAILS_BYTES` is 524288 so the structured alignment payload can be
stored without truncation. Keep a lower deployment-specific limit only when lesson texts are known
to be short enough for that limit.
