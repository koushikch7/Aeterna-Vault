# OWASP ASVS v4.0.3 Level 2 — Self-Attestation Matrix

**Application:** Aeterna Vault  
**Version Assessed:** `v1.8.0`  
**Assessment Date:** `2026-12-10`  
**Maintainer / Author:** Koushik Chalasani (`koushik.ch7@gmail.com`)  
**Scope:** Browser Zero-Knowledge WebCrypto Engine, Express REST API (`server.ts`), Dual-Dialect SQL Persistence (MySQL 8.0+ / Oracle HeatWave & PostgreSQL 15+ / Cloud SQL), One-Time Interactive Setup Engine.

> **Transparency Note:** This document is a **public developer self-attestation** mapping Aeterna Vault's verified technical controls and automated tests to OWASP ASVS v4.0.3 Level 2 requirements. It is not a third-party CPA or CREST audit certificate.

---

## Control Verification Summary

| ASVS Section | Control Focus | Status | Implementation Evidence & Verification |
| :--- | :--- | :---: | :--- |
| **V1. Architecture** | Strict separation of client-side cryptographic trust zone from zero-knowledge backend | **Verified** | `src/crypto/vaultCrypto.ts`, `src/db/vaultValidation.ts`, `docs/TECHNICAL_ARCHITECTURE.md` |
| **V2. Authentication** | Strong key stretching (`PBKDF2-SHA256`, 600,000 iters, 16B random salt), constant-time verifier check, verified RS256 OAuth Bearer JWTs held in RAM only | **Verified** | `src/crypto/vaultCrypto.ts` (`constantTimeEqual`), `src/middleware/auth.ts`, `src/context/AuthContext.tsx` |
| **V3. Session Management** | Stateless Firebase ID token verification on every API call; zero session tokens or keys in `localStorage`; lock/sign-out clears MVK from RAM | **Verified** | `src/context/AuthContext.tsx`, `src/App.tsx` (`handleLockVault`, `handleSignOut`) |
| **V4. Access Control** | Multi-tenant row-level isolation (`owner_uid = req.user.uid`) across all 11 tables; fail-closed auth (`401`); permanent one-time setup sealing (`.aeterna-setup.lock`, `302` on `/setup`, `404` on `/api/setup/*`) | **Verified** | `src/db/mysqlStore.ts`, `src/db/vaultStore.ts`, `src/server/firstTimeSetup.ts`, `server.ts` |
| **V5. Validation & Sanitization** | Rejects forbidden plaintext/secret keys (`masterPassphrase`, `rawMasterKey`, `privateKey`, etc.), strict entity/blob ID regex, linear-time Base64 check, array ceilings (`VAULT_STATE_LIMITS`), parameterized SQL (`?` / Drizzle ORM), `multipleStatements: false`, safe preview MIME allowlist | **Verified** | `src/db/vaultValidation.ts`, `src/db/vaultValidation.test.ts`, `ItemInspectorModal.tsx`, `ClaimPortal.tsx` |
| **V6. Stored Cryptography** | Per-record 256-bit `AES-256-GCM` DEKs with unique random 12-byte IVs & 128-bit GCM tags; `RSA-OAEP-2048` (SHA-256) share wrapping; `GF(2^8)` Shamir `K-of-N` threshold custody; TLS encrypted DB transport (`TLS_AES_128_GCM_SHA256`) | **Verified** | `src/crypto/vaultCrypto.ts`, `src/crypto/shamirService.ts`, `src/crypto/*.test.ts`, `npm run doctor` |
| **V7. Error Handling & Logging** | Redacted JSON error middleware for malformed JSON (`400`), oversized payloads (`413`), unknown `/api/*` (`404`), and server errors (`500`) with zero stack trace leaks; live verifiable SHA-256 hash-chained audit ledger | **Verified** | `server.ts`, `src/crypto/auditVerifier.ts`, `src/crypto/auditVerifier.test.ts` |
| **V8. Data Protection** | Zero plaintext titles, payloads, or files stored server-side; `Cache-Control: no-store, no-cache, must-revalidate, private` on all `/api/*`; `.env` and `.aeterna-setup.lock` restricted to `mode 0600`; compact binary `LONGBLOB`/`BYTEA` storage | **Verified** | `server.ts`, `scripts/doctor.mjs`, `src/server/firstTimeSetup.ts` |
| **V9. Communications** | HTTPS `Strict-Transport-Security` (`max-age=31536000; includeSubDomains`), SQL TLS mode `REQUIRED`/`VERIFY_CA`/`VERIFY_IDENTITY` enforced by default | **Verified** | `server.ts`, `src/db/mysqlStore.ts`, `docs/SECURITY_BADGES_TODO.md` |
| **V12. Files & Resources** | 25 MB per-file binary cap (`413`), strict `blobId` traversal block, inline preview allowlist (`application/pdf`, PNG, JPEG, WebP, GIF) forcing `application/octet-stream` for HTML/SVG/active files, CA certificate `.pem`/`.crt`/`.cer` path guard | **Verified** | `server.ts`, `src/db/vaultValidation.ts`, `ItemInspectorModal.tsx`, `ClaimPortal.tsx` |
| **V13. API & Web Services** | Sliding-window rate limiting (`180 req/min` general, `15 req/min` setup), same-origin CSRF check on setup mutations, `Content-Type: application/json` enforcement, cloud metadata SSRF blocking | **Verified** | `src/middleware/rateLimit.ts`, `src/server/firstTimeSetup.ts`, `server.ts` |
| **V14. Configuration & Build** | `X-Powered-By` disabled, production `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, non-root Docker (`USER node`), automated CI + CodeQL + Dependabot + Sigstore provenance | **Verified** | `server.ts`, `Dockerfile`, `.github/workflows/*`, `.github/dependabot.yml` |

---

## Re-Verification Procedure

Run the full automated verification suite on any release tag:

```bash
npm run verify:license
npm run lint
npm test
npm run build
npm run doctor
```
