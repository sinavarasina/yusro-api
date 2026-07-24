# Security Policy

## Core Rules

- Never commit `.env`, database URLs, JWT secrets, cron secrets, or S3 secrets.
- Mobile clients may access only the API and public lesson-audio URLs.
- User recordings must never be uploaded to the API or S3.
- On-device NLP results remain `client_reported` until device attestation is introduced.
- Passwords are stored as scrypt hashes; refresh tokens are stored as hashes.
- Administrator routes require an access token whose database-backed role is `admin`.
- Lesson-audio uploads use presigned URLs bound to the expected MIME type and size.

## Reporting a Vulnerability

Report vulnerabilities privately to the maintainers. Do not include credentials, user data, assessment results, or recordings in public issues.
