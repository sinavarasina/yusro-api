# Reading assessment payload v1

`POST /v1/assessments/{sessionId}/result` remains backward compatible. `analysis` is optional for
older clients and may be `null`. YUSRO Android sends it for builds that include the local Whisper
runtime.

## Request example

```json
{
  "nonce": "<session nonce>",
  "overallScore": 50.0,
  "confidence": 0.84,
  "processingDurationMs": 1380,
  "audioSha256": "<64 hex characters>",
  "metrics": [
    { "code": "character_accuracy", "value": 50.0, "unit": "percent" },
    { "code": "word_accuracy", "value": 50.0, "unit": "percent" },
    { "code": "mean_token_probability", "value": 0.84, "unit": "ratio" }
  ],
  "details": {
    "engine": "whisper.cpp",
    "language": "ar",
    "scoringVersion": "arabic-grapheme-1.0"
  },
  "analysis": {
    "schemaVersion": 1,
    "scoringVersion": "arabic-grapheme-1.0",
    "referenceText": "بَ تَ",
    "recognizedText": "بَ دَ",
    "characterScore": 50.0,
    "wordScore": 50.0,
    "characters": [
      {
        "referenceStart": 0,
        "referenceEnd": 2,
        "expected": "بَ",
        "observed": "بَ",
        "status": "correct",
        "score": 100.0
      },
      {
        "referenceStart": 3,
        "referenceEnd": 5,
        "expected": "تَ",
        "observed": "دَ",
        "status": "substitution",
        "score": 0.0
      }
    ],
    "words": [
      {
        "referenceStart": 0,
        "referenceEnd": 2,
        "expected": "بَ",
        "observed": "بَ",
        "status": "correct",
        "score": 100.0
      },
      {
        "referenceStart": 3,
        "referenceEnd": 5,
        "expected": "تَ",
        "observed": "دَ",
        "status": "substitution",
        "score": 0.0
      }
    ]
  }
}
```

## Status values

- `correct`: aligned base character/word is correct.
- `diacritic_mismatch`: both transcripts explicitly contain a diacritic and they differ.
- `substitution`: a reference character/word was recognized as another value.
- `omission`: a reference character/word was not recognized.
- `insertion`: the recognized transcript contains an extra character/word. Insertions use an empty
  source range because no reference character exists to highlight.

`referenceStart` and `referenceEnd` are a half-open UTF-16 range (`start <= index < end`) into
`referenceText`, matching Kotlin `String` and Compose `AnnotatedString` indexing.

## Persistence and response

The service merges `analysis` into `details.readingAssessment` before writing the JSONB diagnostic
payload. Existing database tables and old clients remain valid. `GET /v1/assessments/{sessionId}`
therefore returns the saved object under:

```json
{
  "data": {
    "result": { "overallScore": 50.0, "confidence": 0.84, "trustLevel": "client_reported" },
    "metrics": [],
    "details": {
      "readingAssessment": { "schemaVersion": 1 }
    }
  }
}
```
