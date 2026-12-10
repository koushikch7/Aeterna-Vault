# Changelog

All notable changes to **Aeterna Vault** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.8.0] - 2026-12-10

### Added
- **Automated GitHub Security, CI & Signed Release Suite (`.github/`):**
  - `.github/workflows/ci-security.yml`: Automated push/PR checks running `npm run verify:license`, `npm run lint`, `npm test`, `npm run build`, and `npm audit`.
  - `.github/workflows/codeql.yml`: Automated CodeQL JavaScript/TypeScript static security scanning on push, PR, and weekly schedule.
  - `.github/workflows/release-provenance.yml`: Automated tagged release packaging with `SHA256SUMS.txt` and Sigstore Build Provenance Attestation (`actions/attest-build-provenance`).
  - `.github/dependabot.yml`: Weekly automated security PRs for npm and GitHub Actions dependencies.
- **Responsible Disclosure & OWASP ASVS Level 2 Attestation:**
  - Root `SECURITY.md` vulnerability disclosure policy, `public/.well-known/security.txt` (RFC 9116, served live at `/.well-known/security.txt`), and `docs/OWASP_ASVS_L2_ATTESTATION.md` mapping Aeterna Vault controls to OWASP ASVS v4.0.3 Level 2.
- **Live Cryptographic Audit Chain Verifier & Zero-Secret Family Custody Card (`src/crypto/auditVerifier.ts`, `AuditAndOutboxView.tsx`):**
  - One-click in-browser `verifyAuditChain()` recomputes every SHA-256 link from genesis (`GENESIS_00000000`) to head with constant-time comparison to cryptographically prove zero tampering.
  - Exportable zero-secret **Family Emergency Custody Briefing** containing policy rules, nominee RSA-OAEP fingerprints, and plain-language instructions with zero passwords or decrypted vault contents.
- **License Provenance, Attribution Guard & Open-Core Extension Boundary:**
  - Added root `NOTICE`, `src/config/provenance.ts`, `scripts/verify-license.mjs` (`npm run verify:license`), `src/config/provenance.test.ts`, and `src/server/extensionHooks.ts` for separating private managed commercial cloud extensions from the public zero-knowledge core.

### Changed
- Updated `package.json` (`name: "aeterna-vault"`, `version: "1.8.0"`, `author`, `license: "SEE LICENSE IN LICENSE"`, `verify:license` script), `scripts/doctor.mjs`, `README.md`, and `docs/SECURITY_BADGES_TODO.md`.

---

## [1.7.0] - 2026-12-10

### Added
- **In-App About & User Guide Page (`src/components/about/AboutGuideView.tsx`):** Added a plain-language, non-technical About Us & User Guide accessible both from the main sidebar (`About & Guide`) and directly from the Sign-In / Unlock screen header. Covers the privacy promise, 4-step user journey, all 4 vault item types, per-item delivery options, quorum choices, step-by-step Vault Owner and Nominee/Family guides, everyday FAQ, and usage license notice.
- **Security Badges & Trust Certifications To-Do Guide (`docs/SECURITY_BADGES_TODO.md`):** Dedicated step-by-step actionable guide for securing free security badges and trust attestations (OpenSSF Best Practices, OWASP ASVS Level 2 self-attestation, Let's Encrypt + Qualys SSL Labs `A+`, Mozilla HTTP Observatory / SecurityHeaders `A+`, GitHub Dependabot/CodeQL/Secret Scanning + RFC 9116 `security.txt`, Sigstore Cosign signed releases, and inherited OCI/GCP cloud certifications).
- **End-to-End Technical & Architecture Reference (`docs/TECHNICAL_ARCHITECTURE.md`):** Comprehensive low-level to high-level developer & architect blueprint covering trust boundaries, tech stack, byte-level WebCrypto & Shamir specifications, 11-table / 26-index dual-dialect SQL internals, Express middleware pipeline, React SPA structure, testing, and anti-cloning / IP protection strategy.
- **Source-Available Personal-Use License (`LICENSE`):** Added an explicit license permitting unmodified personal, non-commercial use as-is while requiring prior written approval from the author (`koushik.ch7@gmail.com`) for any commercial use, customization, modification, white-labeling, or redistribution.

### Changed
- Updated `README.md`, `src/App.tsx`, `src/components/layout/AppShell.tsx`, `src/components/auth/VaultUnlockScreen.tsx`, and `src/types/vault.ts` to integrate the new About & User Guide and documentation index.

---

## [1.6.2] - 2026-12-10

### Security
- **Redacted JSON Error & API 404 Handling (`server.ts`):** Added dedicated body-parser and global Express error middleware so malformed JSON returns clean `400 {"error":"Invalid JSON request body."}`, oversized payloads return `413`, unknown `/api/*` paths return JSON `404`, and unexpected failures return redacted `500` with zero stack trace or server path exposure.
- **Content-Security-Policy (CSP) & Safe Binary Previews (`server.ts`, `ItemInspectorModal.tsx`, `ClaimPortal.tsx`):** Added strict production CSP (`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, Firebase Auth & Google Fonts allowlist) and restricted decrypted inline file previews to safe non-script MIME types (`application/pdf`, PNG, JPEG, WebP, GIF), forcing `application/octet-stream` download-only handling for HTML/SVG/active formats.
- **Payload Amplification Bounds, Entity ID & Base64 Validation (`src/db/vaultValidation.ts`):** Enforced per-collection array size ceilings on `PUT /api/vault/state`, expanded zero-knowledge forbidden secret key checks (`rawMasterKey`, `privateKey`, `decryptedPrivateKey`) to `user` and `nominees` payloads, validated `:id` route parameters (`validateEntityId`), and added linear-time Base64 syntax validation (`validateBase64Payload`) on `PUT /api/vault/blobs/:blobId`.
- **Constant-Time Passphrase Verifier Comparison (`src/crypto/vaultCrypto.ts`):** Replaced direct string inequality in `unlockMasterVault` with `constantTimeEqual()` to prevent timing side-channels on passphrase verification hashes.
- **Documentation & Trust Assurance Roadmap (`docs/SECURITY.md`, `docs/API.md`):** Documented full defensive security audit controls and free, industry-recognized security badges and attestation paths (OpenSSF Best Practices Badge, OWASP ASVS Level 2 self-attestation, Qualys SSL Labs / Mozilla HTTP Observatory A+, GitHub CodeQL/Dependabot, and inherited OCI/GCP infrastructure compliance).

---

## [1.6.1] - 2026-12-10

### Security
- **Strict One-Time Disappearance:** Removed the post-setup locked screen and read-only preview from `/setup`. Once initialized, `GET /setup` and `GET /setup/*` immediately return HTTP `302` redirect to `/`, all mutating `/api/setup/*` endpoints return `404 Not Found` (hiding the setup surface entirely), and `GET /api/setup/status` returns strictly `{ "initialized": true }` with zero server fingerprinting.
- **Auto-Seal Disk Lock (`ensureAutoSealLock`):** Existing configured deployments automatically create `.aeterna-setup.lock` (`mode 0600`, SHA-256 sealed, zero secrets) on boot so even accidental `.env` removal cannot re-open web setup.
- **Bootstrap Token TTL & Hard Lockout:** Enforced a 30-minute expiry window and global 5-failure lockout (`423 Locked`) that immediately purges the RAM bootstrap token until host restart, plus `15 req/min` rate limiting, `Content-Type: application/json` enforcement, and same-origin (`Origin` vs `Host`) CSRF protection.
- **SSRF & Path Traversal Blocking + Error Redaction:** Blocked cloud instance metadata endpoints (`169.254.0.0/16`, `metadata.google.internal`, `fd00:ec2::254`) as DB hosts, restricted CA files strictly to `.pem`/`.crt`/`.cer` without `..` traversal, and redacted raw SQL driver errors.
- **Global Enterprise HTTP Security Headers (`server.ts`):** Added `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Robots-Tag: noindex, nofollow` on `/api/*`, and HTTPS `Strict-Transport-Security`.

---

## [1.6.0] - 2026-12-09

### Added
- **First-Time-Only Interactive Web Setup Wizard (`/setup` & `src/components/setup/FirstTimeSetupWizard.tsx`):**
  - Automatically activates ONLY on fresh, unconfigured deployments (no configured database and no `.aeterna-setup.lock`), guiding operators through 4 stages: Preflight & One-Time Token Authorization, Database Connection (MySQL 8.0+ / Oracle HeatWave or PostgreSQL / Cloud SQL with live TLS **Test Connection**), 100K+ Scale Defaults, and Review & Permanent Lock.
  - Displays a clean **First-Time Setup Locked** confirmation (with optional read-only walkthrough) when `/setup` is visited on an already-configured deployment, while keeping `/` uncluttered for normal vault users.
- **First-Time Setup Engine & One-Time Lock (`src/server/firstTimeSetup.ts` & `/api/setup/*`):**
  - Generates a 256-bit RAM-only bootstrap token printed exclusively to the server console on unconfigured boot and verified via timing-safe SHA-256 comparison (`X-Setup-Token`) behind a strict `20 req/min` rate limiter.
  - Atomically writes `.env` (`0600`), initializes all 11 tables + 26 composite indexes, creates `.aeterna-setup.lock` (`0600`, zero secrets), purges the bootstrap token from RAM, hot-binds the live SQL store, and permanently returns `403 Forbidden` on any subsequent setup mutation.
- **First-Time Lock Unit Tests (`src/server/firstTimeSetup.test.ts`):** Verifies lock detection, `0600` lock file creation, timing-safe token verification, and payload validation against SQL/CRLF injection.

### Changed
- **CLI First-Time Lock Parity (`scripts/setup.mjs` & `install.sh`):** Writes `.aeterna-setup.lock` (`0600`) after successful setup and guards existing installations unless `--reconfigure` is explicitly passed.
- Updated `.gitignore`, `.dockerignore`, `README.md`, `docs/INSTALLATION.md`, and `docs/API.md` for `.aeterna-setup.lock` and first-time interactive setup workflows.

---

## [1.5.0] - 2026-12-09

### Added
- **One-Command Hands-Free Installer (`install.sh` / `npm run install:quick`):** Automated single-command bootstrap that validates Node.js `>= 20.19`, installs dependencies, runs `scripts/setup.mjs` (interactive or zero-prompt `--yes`), runs `scripts/doctor.mjs`, and supports optional `--build`, `--test`, `--start`, and `--dry-run` flags.
- **Read-Only Preflight Diagnostics (`scripts/doctor.mjs` / `npm run doctor`):** Verifies Node.js runtime, `.env` presence & `0600` permissions, `firebase-applet-config.json`, live TLS database connectivity, all 11 tables (`ROW_FORMAT=DYNAMIC`), `sync_version`, binary `ciphertext_bin`, and all 26 composite indexes without modifying data.
- **Production Container Suite (`Dockerfile`, `docker-compose.yml`, `.dockerignore`):** Multi-stage Node 22 Alpine non-root (`USER node`) container with built-in HTTP healthcheck, external OCI HeatWave / Cloud SQL support via `.env`, and optional `--profile local-mysql` (auto-initializing `database/mysql/schema.sql`) and `--profile local-postgres` profiles.
- **Setup & Container Verification Tests (`src/db/setupWorkflow.test.ts`):** Automated unit tests covering CLI flag parsing, `.env` generation/round-trip escaping with 100K+ scale defaults, and installer/Docker hardening invariants.

### Changed
- **Hands-Free & Secure Setup Wizard (`scripts/setup.mjs`):** Added full non-interactive automation (`--yes`/`-y`/`--non-interactive`, `--dry-run`, `--env-file=`, `--host=`, `--port=`, `--database=`, `--user=`, `--ssl-mode=`, `--apply-schema`, `--verify`), masked terminal password prompts, automatic `scripts/migrate-mysql-scale.mjs` execution after schema init, and live TLS DB connection verification.
- Updated `README.md`, `docs/INSTALLATION.md`, and `package.json` with one-command installer, Docker Compose, and `npm run doctor` documentation.

---

## [1.4.1] - 2026-12-09

### Added
- **Centralized Production Defaults (`src/config/defaults.ts`):** Consolidated industry-standard non-secret defaults for release policies (`30d` inactivity, `7d` alert interval, `7d` veto window, `75%` quorum, proof required), OWASP cryptography (`PBKDF2-600k`), pagination (`100` default / `500` max), SQL connection pools (`25` max connections tuned for OCI HeatWave `max_connections=200`, `200` queue ceiling), and API rate limiting (`180 req/min`).
- **Zero-Knowledge API Security & No-Cache Headers (`server.ts`):** Disabled `X-Powered-By` fingerprinting and applied `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin` on all `/api/*` responses.

### Changed
- **MySQL Driver Hardening (`src/db/mysqlStore.ts`):** Explicitly set `multipleStatements: false` (stacked-query defense-in-depth) and `supportBigNumbers: true` alongside centralized pool defaults.
- **Setup Wizard & Environment Defaults (`scripts/setup.mjs`):** Updated interactive setup to populate all production pool and rate-limit defaults directly into generated `.env` files so operators can adjust them anytime.

---

## [1.4.0] - 2026-12-09

### Added
- **100,000+ (1 Lakh+) User Database Scalability Architecture (MySQL / Oracle HeatWave & PostgreSQL Parity):**
  - Added 18 new high-selectivity composite indexes (26 total across all 11 tables) covering Dead-Man's Switch inactivity sweeps (`idx_users_inactivity_sweep`), global policy escalation sweeps (`idx_policies_state_sweep`), veto expiry sweeps (`idx_claims_veto_sweep`), one-time public reveal slug lookups (`idx_policy_rules_public_slug`), and O(log N) item/nominee cascade deletes (`idx_policy_rules_item`, `idx_key_shares_item`, `idx_key_shares_nominee`).
  - Added `users.sync_version` monotonic concurrency counter and `encrypted_blobs.ciphertext_bin` (`LONGBLOB` in MySQL / `BYTEA` in PostgreSQL) raw binary storage, cutting encrypted document storage and buffer-pool footprint by 25% (eliminating 33% Base64 inflation) with transparent legacy read fallback.
  - Added idempotent in-place MySQL / HeatWave scale migration script (`scripts/migrate-mysql-scale.mjs`, `npm run db:optimize:mysql`) setting `ROW_FORMAT=DYNAMIC`, creating all 26 composite indexes, and refreshing InnoDB optimizer statistics (`ANALYZE TABLE`).
  - Added pure scalability utilities (`src/db/scaleUtils.ts`) and unit tests (`src/db/scaleUtils.test.ts`).
  - Added lightweight atomic heartbeat endpoint `POST /api/vault/checkin` and clamped `?limit=&offset=` pagination across `GET /api/vault/items`, `/api/vault/nominees`, `/api/vault/policies`, and `/api/vault/audit`.
  - Added zero-dependency sliding-window API rate limiter (`X-RateLimit-*`, `429`) and Gzip JSON response compression middleware (`src/middleware/rateLimit.ts`), plus graceful `SIGTERM`/`SIGINT` SQL pool draining in `server.ts`.

### Changed
- **Eliminated Write Amplification in `syncUserVaultState`:** Replaced full delete-and-reinsert row loops with 200-row chunked multi-row parameterized upserts, targeted orphan pruning (`id NOT IN (...)`) for mutable tables, and append-only `INSERT IGNORE` / `ON CONFLICT DO NOTHING` for `audit_logs` and `notifications` (preserving complete history beyond the bounded 500-row UI load window).
- **Production Connection Pool Tuning:** Replaced hardcoded 10-connection pools with env-configurable pools (`MYSQL_POOL_LIMIT=25`, bounded `MYSQL_QUEUE_LIMIT=200`, TCP keep-alive, idle timeout; `PG_POOL_MAX=25`, `PG_STATEMENT_TIMEOUT_MS=15000`) and explicit column projections across all MySQL queries.
- Updated `docs/DATABASE.md`, `docs/API.md`, `docs/INSTALLATION.md`, `README.md`, `SPEC.md`, and `.env.example` with complete 100K+ scaling architecture and tuning guidance.

---

## [1.3.2] - 2026-12-09

### Fixed
- **MySQL Schema Initializer (`scripts/setup.mjs`):** Updated `applyMySqlSchema` to strip `--` SQL comment headers cleanly before splitting DDL statements and automatically run `CREATE DATABASE IF NOT EXISTS` when connecting to a freshly provisioned MySQL / Oracle HeatWave server with no pre-existing user database.

### Changed
- Installed the `mysql2` runtime driver in `package.json` for direct TLS-encrypted MySQL / Oracle HeatWave MySQL connectivity (`DB_DIALECT=mysql`).

---

## [1.3.1] - 2026-12-09

### Added
- **End-to-End User & Custodian Guide (`docs/USER_GUIDE.md`):** Documented multi-device Google Sign-In, encrypted record management, nominee RSA-OAEP onboarding, release policy configuration, automatic login check-in, emergency veto, claim/quorum workflows, Burn-After-Read confessions, and the Escalation Time-Machine.
- **Mandatory Documentation Maintenance Policy:** Codified continuous documentation update rules in `AGENTS.md` (Section 7), `SPEC.md` (Section 7), `CONTRIBUTING.md`, and `README.md` so `CHANGELOG.md`, `README.md`, and `docs/*` are updated on every code change or improvement.

### Changed
- Synchronized `AGENTS.md` and `SPEC.md` with the current v1.3.x full-stack architecture (Firebase Auth, automatic login check-in, dual PostgreSQL + MySQL / Oracle HeatWave support, and interactive setup wizard).
- Updated `README.md` project structure and documentation index to link `docs/USER_GUIDE.md`, `SPEC.md`, and `AGENTS.md`.

---

## [1.3.0] - 2026-12-09

### Added
- **Dual-Dialect Relational Database Support (PostgreSQL + MySQL 8.0+ / Oracle HeatWave MySQL):**
  - Added `database/mysql/schema.sql` with all 11 multi-tenant `InnoDB` (`utf8mb4_unicode_ci`) tables mirroring the PostgreSQL schema.
  - Added `src/db/mysqlStore.ts` implementing full parameterized CRUD, ACID transactions, and TLS/CA certificate configuration for MySQL 8.0+ and Oracle HeatWave MySQL.
  - Added `src/db/adapter.ts` (`resolveDatabaseDialect` / `getVaultDataStore`) to switch cleanly between PostgreSQL (`DB_DIALECT=postgresql`, default) and MySQL / HeatWave (`DB_DIALECT=mysql`).
  - Added `src/db/adapter.test.ts` validating dialect resolution, adapter parity, and MySQL DDL schema completeness.
- **Interactive Setup Wizard (`npm run setup`):**
  - Added `scripts/setup.mjs` guiding operators through PostgreSQL or MySQL / Oracle HeatWave MySQL configuration, `.env` generation (`0600` permissions), optional MySQL driver installation, and automatic schema initialization.
- **Comprehensive Documentation Suite:**
  - Added `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `docs/INSTALLATION.md`, `docs/DATABASE.md`, `docs/SECURITY.md`, and `docs/API.md`.
  - Expanded `.env.example` with full PostgreSQL and MySQL / Oracle HeatWave MySQL configuration sections.

### Changed
- Updated `server.ts` to route all authenticated API handlers through `src/db/adapter.ts`.
- Added `setup` and `test` scripts to `package.json`.

---

## [1.2.0] - 2026-12-09

### Added
- **Hosted Cloud SQL PostgreSQL Backend & Multi-Device Sync:**
  - Provisioned managed PostgreSQL schema (`src/db/schema.ts`) via Drizzle ORM (`src/db/drizzle.config.ts`) and lazy `pg.Pool` connection pooling (`src/db/index.ts`).
  - Implemented `src/db/vaultStore.ts` with multi-tenant composite primary keys `(owner_uid, id)` keyed by Firebase Auth UID and sanitized two-layer error handling.
  - Implemented `src/db/vaultValidation.ts` and `src/db/vaultValidation.test.ts` enforcing server-side zero-knowledge payload invariants (rejecting plaintext leakage fields).
  - Created full-stack Express server (`server.ts`) mounting authenticated `/api/auth/me`, `/api/vault/state`, `/api/vault/items`, `/api/vault/blobs`, `/api/vault/nominees`, `/api/vault/policies`, and `/api/vault/audit` routes alongside Vite middleware.
- **Firebase Authentication (Google Sign-In):**
  - Added `src/lib/firebase.ts`, `src/lib/firebase-admin.ts`, `src/middleware/auth.ts`, and `src/context/AuthContext.tsx` using `signInWithPopup` and in-memory Bearer ID tokens.
  - Added `CloudApiRepository` and `AdaptiveVaultRepository` in `src/store/repository.ts` supporting seamless multi-device cloud persistence alongside local sample preview mode.
  - Updated `VaultUnlockScreen` and `AppShell` with Google Sign-In and Sign Out controls.

---

## [1.1.0] - 2026-12-09

### Added
- **Automatic Owner Check-In on Login:**
  - Extended `applyOwnerVetoOrCheckIn` in `src/engine/escalationEngine.ts` with `AUTO_LOGIN` trigger support.
  - Unlocking an existing vault now automatically records an `OWNER_LOGIN_AUTO_CHECK_IN` (or `OWNER_LOGIN_AUTO_VETO` when resetting escalating policies / revoking active claims), updates `lastCheckInAt`, and appends to the SHA-256 audit chain.
  - Added unit test coverage for `AUTO_LOGIN` in `src/engine/escalationEngine.test.ts`.

### Changed
- **Pure-White Enterprise UI Redesign:**
  - Rebuilt visual design system on pure white (`#FFFFFF`) and crisp slate surfaces with institutional typography, subtle micro-animations, custom infographics (`VaultInfographics.tsx`), passphrase entropy meter, policy coverage rings, and responsive desktop/mobile navigation.

---

## [1.0.0] - 2026-12-08

### Added
- **Zero-Knowledge Vault & Cryptographic Core:**
  - Implemented client-side `PBKDF2-SHA256` (600,000 iterations), `AES-256-GCM` record and binary document encryption, and 2048-bit `RSA-OAEP` nominee key wrapping (`src/crypto/vaultCrypto.ts`).
  - Integrated `shamir-secret-sharing` (`GF(2^8)`) threshold key splitting and reconstruction (`src/crypto/shamirService.ts`).
- **4-Alert Escalation Engine & Owner Veto:**
  - Implemented deterministic policy escalation (`ACTIVE -> ALERT_1_SENT -> ALERT_2_SENT -> ALERT_3_SENT -> NOMINEE_TRIGGERED -> CLAIM_UNDER_REVIEW -> VETO_COOLING_WINDOW -> RELEASED`), quorum math, item-level routing, and immediate owner veto (`src/engine/escalationEngine.ts`).
- **End-to-End Legacy Workflows:**
  - Built Vault Dashboard (`SECRET`, `NOTE`, `DOCUMENT`, `CONFESSION` CRUD + ciphertext inspector), Nominee Registry (RSA-OAEP onboarding + encrypted recovery keyfile export), Policy Builder, Claim & Legacy Portal (proof hashing, legal attestation, quorum share submission, one-time Burn-After-Read public confessions), Audit Trail & Alert Outbox, and Escalation Time-Machine.
  - Shipped cryptographically authentic Elena Vance Sample Vault with 6 encrypted items (including in-browser PDF deeds), 4 RSA-OAEP verified nominees, and 2 armed policies.
