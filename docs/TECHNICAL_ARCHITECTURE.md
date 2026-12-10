# Aeterna Vault — End-to-End Technical & Architecture Reference

This document provides a complete, **low-level to high-level** engineering reference for **Aeterna Vault**. Any software engineer, security reviewer, or solutions architect reading this guide can understand the product mission, cryptographic boundaries, runtime stack, database internals, API surface, frontend state flow, deployment topology, and intellectual property protections end to end.

---

## 1. High-Level Overview (Non-Technical & Product Context)

**What Aeterna Vault Solves:**
People store critical life and estate assets—property deeds, wills, hardware wallet recovery seeds, bank credentials, emergency medical directives, and private final letters—across fragile paper files or centralized password managers that either expose plaintext to a cloud provider or leave families locked out after an unexpected tragedy.

**How Aeterna Vault Works:**
1. **Zero-Knowledge Vault:** Every item and attached binary document is encrypted inside the owner's browser before transmission. The server and database store only opaque ciphertexts and public keys.
2. **Trusted Custodians (Nominees):** The owner invites family members, legal counsel, or trustees. Each nominee generates an asymmetric keypair in-browser so secret shares can be encrypted exclusively for them.
3. **Conditional Dead-Man's Switch & Quorum:** The owner defines inactivity thresholds (e.g., 30 days) and quorum thresholds (e.g., 3-of-4 nominees). If the owner stops checking in, 3 staged warning alerts are sent to the owner before a 4th alert notifies nominees.
4. **Proof, Quorum & Veto Safety Net:** To unlock an estate policy, nominees must upload legal proof, sign an attestation, and reach the cryptographic `K-of-N` Shamir share threshold—which then triggers a mandatory **Owner Veto Cooling-Off Window** (default 7 days). Any owner login or manual check-in immediately cancels active escalations and revokes pending claims.
5. **Conditional Routing & Burn-After-Read:** Items can be routed to specific nominees, all nominees, external email contacts, or one-time public confession links that permanently overwrite ciphertext upon first read.

---

## 2. System Architecture & Trust Boundaries

```text
================================================================================
 TRUST ZONE A: CLIENT BROWSER (ONLY PLACE PLAINTEXT & RAW KEYS EVER EXIST)
================================================================================
  React 19 SPA (Vite 8 + Tailwind CSS v4 + Motion)
   ├── WebCrypto Engine (src/crypto/vaultCrypto.ts)
   │     ├── PBKDF2-SHA256 (600,000 iters, 16B salt) -> 256-bit KEK + Auth Verifier
   │     ├── AES-256-GCM (12B random IV, 128-bit tag) -> Wraps 256-bit Master Vault Key (MVK)
   │     ├── Per-Item 256-bit DEK -> Encrypts Title, JSON Payload, and Binary Files
   │     └── RSA-OAEP (2048-bit, SHA-256) -> Wraps per-nominee Shamir shares
   ├── Shamir Secret Sharing (src/crypto/shamirService.ts) -> GF(2^8) K-of-N split/combine
   ├── Escalation Engine (src/engine/escalationEngine.ts) -> Pure deterministic FSM
   └── Adaptive Repository (src/store/repository.ts)
         ├── Authenticated Mode -> HTTPS REST + Bearer Firebase ID Token
         └── Local Preview Mode -> IndexedDB (aeterna_vault_db) + localStorage
================================================================================
                                    |
                                    | HTTPS (TLS 1.2/1.3)
                                    | Authorization: Bearer <Firebase ID Token>
                                    | Payload: Ciphertext, IVs, Auth Tags, Wrapped DEKs ONLY
                                    v
================================================================================
 TRUST ZONE B: APPLICATION SERVER (ZERO-KNOWLEDGE — CANNOT DECRYPT VAULT DATA)
================================================================================
  Node.js 22+ / Express 4 (server.ts)
   ├── Global HTTP Security Headers (CSP, HSTS, nosniff, COOP, Permissions-Policy)
   ├── One-Time Interactive Setup Gate (src/server/firstTimeSetup.ts)
   │     └── Auto-sealed via .aeterna-setup.lock (mode 0600) -> 302 /setup & 404 API
   ├── JSON Body Parser (50 MB cap) + Redacted JSON Error Middleware
   ├── Sliding-Window IP Rate Limiter (180 req/min) + Gzip Compression (>1 KB)
   ├── Firebase Admin JWT Verification (src/middleware/auth.ts) -> req.user.uid
   ├── Zero-Knowledge Validator (src/db/vaultValidation.ts)
   │     └── Rejects forbidden plaintext keys, caps array sizes, validates IDs & Base64
   └── Dual-Dialect Data Store Adapter (src/db/adapter.ts)
================================================================================
                       |                                      |
         DB_DIALECT=postgresql (default)               DB_DIALECT=mysql
                       |                                      |
                       v                                      v
================================================================================
 TRUST ZONE C: PERSISTENCE LAYER (TLS ENCRYPTED IN TRANSIT, 100K+ SCALE TUNED)
================================================================================
  PostgreSQL 15+ / Google Cloud SQL          MySQL 8.0+ / Oracle HeatWave MySQL
   ├── Drizzle ORM + pg.Pool (max=25)         ├── mysql2/promise TLS Pool (max=25)
   ├── BYTEA compact binary blobs             ├── LONGBLOB compact binary blobs
   ├── 11 tables + 26 composite indexes       ├── 11 tables (InnoDB, ROW_FORMAT=DYNAMIC)
   └── src/db/schema.ts + vaultStore.ts       └── database/mysql/schema.sql + mysqlStore.ts
================================================================================
```

---

## 3. Technology Stack, Frameworks & Tools

| Layer | Technology / Library | Purpose & Engineering Rationale |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>= 20.19` (Docker: Node 22 Alpine) | Native WebCrypto parity between browser and Node test runner (`node:test`). |
| **Language** | TypeScript `5.8` (strict mode) | Shared domain contracts (`src/types/vault.ts`) across frontend, API, and DB stores. |
| **Frontend UI** | React `19`, Vite `8`, Tailwind CSS `v4`, Motion, Lucide React | High-craft institutional SaaS UI with hardware-accelerated transitions and zero runtime CSS bloat. |
| **Cryptography** | Native WebCrypto API + `shamir-secret-sharing` | Audited browser/Node C++ crypto primitives (`PBKDF2`, `AES-GCM`, `RSA-OAEP`, `SHA-256`) plus `GF(2^8)` Shamir threshold splitting. |
| **Backend Server** | Express `4`, `tsx`, `dotenv` | Single-process full-stack server mounting Vite middleware in dev and static `dist/` in production with graceful pool drain on `SIGTERM`/`SIGINT`. |
| **Authentication** | Firebase Auth (Client SDK) + `firebase-admin` (Server) | Google Sign-In OAuth with memory-only ID tokens verified server-side via RS256 JWKS. |
| **PostgreSQL Stack** | `pg`, `drizzle-orm`, `drizzle-kit` | Type-safe parameterized queries and schema migrations for PostgreSQL 15+ and Google Cloud SQL. |
| **MySQL Stack** | `mysql2/promise` | Parameterized prepared queries (`?`), `multipleStatements: false`, TLS (`TLS_AES_128_GCM_SHA256`), tuned for MySQL 8.0+ and Oracle HeatWave MySQL. |
| **Testing** | Node built-in `node:test` + `tsx`, Playwright CLI | Zero-dependency unit tests for crypto, Shamir, escalation FSM, validation, setup lock, and scale utilities; real Chromium E2E checks. |
| **DevOps & Setup** | `install.sh`, `scripts/setup.mjs`, `scripts/doctor.mjs`, `Dockerfile`, `docker-compose.yml` | Hands-free CLI installer, preflight diagnostics, one-time web setup wizard, and non-root multi-stage container image. |

---

## 4. Low-Level Cryptographic Specification

All cryptographic functions live in `src/crypto/vaultCrypto.ts` and `src/crypto/shamirService.ts`.

### 4.1 Key Derivation & Master Vault Unlock
- **Master Salt:** `16 bytes` CSPRNG (`crypto.getRandomValues`).
- **Key Encryption Key (KEK):** `PBKDF2-HMAC-SHA256`, `600,000` iterations (OWASP 2023+ recommendation), outputs non-extractable 256-bit `AES-GCM` `CryptoKey`.
- **Domain-Separated Auth Verifier:** `SHA-256(PBKDF2-HMAC-SHA256(passphrase, salt || ":AETERNA_AUTH_VERIFY_V1", 600000))`.
- **Constant-Time Verification:** `constantTimeEqual(a, b)` performs a full UTF-8 byte XOR sweep without short-circuiting before attempting MVK decryption.
- **Master Vault Key (MVK):** `32 bytes` (`256-bit`) random symmetric key generated at vault creation, wrapped under the KEK with `AES-256-GCM` (`12-byte` random IV, `128-bit` auth tag). The raw MVK lives **only in React state RAM** and is wiped on Lock Vault or Sign Out.

### 4.2 Per-Item Envelope Encryption
- Each vault item (`SECRET`, `NOTE`, `DOCUMENT`, `CONFESSION`) generates a brand-new `32-byte` **Data Encryption Key (DEK)**.
- **Title Encryption:** `AES-256-GCM(UTF-8 title, DEK, random 12B IV)` -> Base64 ciphertext + IV + 16-byte GCM auth tag.
- **Payload Encryption:** `AES-256-GCM(JSON payload, DEK, random 12B IV)` -> Base64 ciphertext + IV + 16-byte GCM auth tag.
- **Binary Attachment Encryption (up to 25 MB):** `AES-256-GCM(raw file bytes, DEK, random 12B IV)` + plaintext `SHA-256` integrity digest; stored as compact raw binary (`LONGBLOB` / `BYTEA`).
- **DEK Wrapping:** `AES-256-GCM(DEK, MVK, random 12B IV)`. Updating an item rotates to a fresh DEK and re-splits Shamir shares for linked policies.

### 4.3 Shamir's Secret Sharing & Nominee Asymmetric Custody
- **Nominee Keypair:** `2048-bit RSA-OAEP` (`SHA-256`, `publicExponent = 65537`).
  - Public key exported as `SPKI` (Base64) + 12-byte colon-delimited SHA-256 fingerprint.
  - Private key (`PKCS#8`) encrypted in-browser with the nominee's recovery passphrase (`PBKDF2-SHA256`, `150,000` iterations + `AES-256-GCM`) and exportable as `AETERNA_NOMINEE_KEYFILE_V1`.
- **Threshold Splitting:** For any policy with `N` verified nominees and quorum `K` (`1 <= K <= N`):
  - If `N === 1`, the single share equals the 32-byte DEK wrapped with that nominee's RSA-OAEP public key.
  - If `N >= 2`, `split(dekBytes, N, K)` splits over `GF(2^8)`. Each share is independently RSA-OAEP encrypted for its specific nominee (`nominee_key_shares.encrypted_share_hex`).
  - **Mathematical Guarantee:** Any `K - 1` shares yield zero Shannon information about the DEK.

### 4.4 Tamper-Evident Audit Chain
Every audit entry computes:
```text
integrityHash = SHA-256(prevHash + "|" + actor + "|" + action + "|" + details + "|" + timestamp)
```
where the genesis entry uses `prevHash = "GENESIS"`. Modifying or deleting any historical entry breaks the chain.

---

## 5. Escalation State Machine (`src/engine/escalationEngine.ts`)

Pure, deterministic state transitions verified by unit tests (`src/engine/escalationEngine.test.ts`):

```text
ACTIVE
  │  (elapsedDays >= inactivityDays)
  ▼
ALERT_1_SENT  ───(+alertIntervalDays)───► ALERT_2_SENT ───(+alertIntervalDays)───► ALERT_3_SENT
                                                                                       │ (+alertIntervalDays)
                                                                                       ▼
                                                                             NOMINEE_TRIGGERED (Alert 4)
                                                                                       │ (Nominee uploads proof + attestation)
                                                                                       ▼
                                                                              CLAIM_UNDER_REVIEW
                                                                                       │ (K-of-N nominees approve & unwrap shares)
                                                                                       ▼
                                                                             VETO_COOLING_WINDOW (default 7 days)
                                                                                       │ (nowMs >= claim.vetoEndsAt)
                                                                                       ▼
                                                                                   RELEASED

[SAFETY OVERRIDE]: At ANY state prior to RELEASED, Owner Login (AUTO_LOGIN) or Manual Veto
immediately transitions policy -> ACTIVE, revokes pending claims -> VETOED_REVOKED,
updates users.last_check_in_at, and appends an immutable audit log entry.
```

---

## 6. Database Layer & 100,000+ (1 Lakh+) Scale Engineering

Both PostgreSQL (`src/db/schema.ts`, `src/db/vaultStore.ts`) and MySQL / Oracle HeatWave (`database/mysql/schema.sql`, `src/db/mysqlStore.ts`) implement identical multi-tenant relational models dispatched at runtime by `src/db/adapter.ts`.

### 6.1 The 11 Multi-Tenant Tables
All tenant tables use composite primary keys `(owner_uid, id)` (or `(owner_uid, blob_id)`) so InnoDB clustered indexes colocate each user's data sequentially on disk and prevent cross-tenant collisions:
1. `users` — Primary key `uid`; stores KDF parameters, wrapped MVK, owner public key, `last_check_in_at`, `status`, and monotonic `sync_version`.
2. `vault_items` — Encrypted titles, encrypted payloads, IVs, GCM auth tags, wrapped DEKs, `file_meta` JSON, `destroyed_after_read`.
3. `encrypted_blobs` — Compact raw binary attachments (`LONGBLOB` in MySQL / `BYTEA` in PostgreSQL) avoiding 33% Base64 storage inflation, with legacy Base64 read fallback.
4. `nominees` — Custodian identity, RSA-OAEP public key, fingerprint, encrypted private key backup, verification status.
5. `release_policies` — Inactivity thresholds, alert intervals, quorum type/percent/count, veto window, escalation state.
6. `policy_item_rules` — Per-item recipient routing (`SPECIFIC_NOMINEES`, `ALL_NOMINEES`, `EXTERNAL_RECIPIENTS`, `PUBLIC_ONE_TIME_LINK`), burn-after-read flags, `public_slug`.
7. `nominee_key_shares` — RSA-OAEP wrapped Shamir shares (`share_index`, `threshold_k`, `total_shares`).
8. `claims` — Nominee proof document SHA-256 hash, category, extracted metadata, legal attestation, `veto_ends_at`.
9. `nominee_votes` — Per-nominee `APPROVE`/`REJECT` decisions and unwrapped shares submitted during quorum review.
10. `audit_logs` — Append-only SHA-256 hash-chained immutable activity ledger.
11. `notifications` — Append-only escalation alert & veto outbox records.

### 6.2 Scale Optimizations for 100,000+ Users
- **26 Composite Secondary Indexes:** Including covering sweep indexes for background Dead-Man's Switch checks (`idx_users_inactivity_sweep (vault_initialized, status, last_check_in_at)`), policy state sweeps (`idx_policies_state_sweep`), veto expiry sweeps (`idx_claims_veto_sweep`), public slug lookups (`idx_policy_rules_public_slug`), and `O(log N)` item/nominee cascade deletes.
- **Differential Chunked Upserts:** `syncUserVaultState()` runs inside a single transaction using **200-row chunked multi-row upserts**, targeted orphan deletion (`NOT IN`), and append-only `INSERT IGNORE` / `ON CONFLICT DO NOTHING` for `audit_logs` and `notifications` (avoiding delete-all-and-reinsert table lock amplification).
- **Lightweight Heartbeat Endpoint (`POST /api/vault/checkin`):** Updates 1 row in `users` + optionally 1 row in `audit_logs` instead of rewriting full vault state on daily logins.
- **Connection Pool Tuning (`src/config/defaults.ts`):** `DB_POOL_MAX=25`, `DB_POOL_QUEUE_LIMIT=200`, `enableKeepAlive: true`, `connectTimeout: 10000ms` (tuned for OCI HeatWave `max_connections=200` across multi-instance deployments).
- **Bounded Reads & Pagination:** `GET /api/vault/state` caps returned `audit_logs` and `notifications` to the latest 500 rows; granular list endpoints support `?limit=100&offset=0` (clamped `1..500`).
- **InnoDB Storage Layout:** All MySQL tables enforce `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci ROW_FORMAT=DYNAMIC` so large ciphertext columns store off-page while keeping B-tree index pages compact in RAM.

---

## 7. Backend Security & Middleware Pipeline (`server.ts`)

Request execution order on every HTTP call:
1. **Fingerprint Removal & Proxy Trust:** `app.disable('x-powered-by')`, `app.set('trust proxy', 1)`.
2. **Global Security Headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Content-Security-Policy` (strict production allowlist + `object-src 'none'; base-uri 'self'; form-action 'self'`), and `Strict-Transport-Security` over HTTPS.
3. **Strict One-Time Setup Gate:**
   - Auto-seals existing configured installs on boot via `.aeterna-setup.lock` (`mode 0600`, SHA-256 sealed).
   - Once locked: `GET /setup` -> `302 -> /`, `GET /api/setup/status` -> `{"initialized":true}`, all mutating `/api/setup/*` -> `404 Not Found`.
   - Before lock: RAM-only 256-bit bootstrap token (`30-min TTL`, `5-failure global 423 lockout`, timing-safe SHA-256 check, same-origin CSRF guard, cloud IMDS SSRF host blocking, CA path-traversal blocking).
4. **JSON Parser (`50mb`) + Redacted Body-Parser Error Handler:** Malformed JSON -> `400 {"error":"Invalid JSON request body."}`, oversized body -> `413` (zero stack traces).
5. **API No-Cache + Gzip Compression (>1 KB) + Sliding-Window Rate Limiter (`180 req/min` default).**
6. **Firebase Auth Guard (`requireAuth`) + Zero-Knowledge Validation (`vaultValidation.ts`):**
   - Rejects forbidden secret keys (`plaintext`, `masterPassphrase`, `rawMasterKey`, `privateKey`, etc.) across items, nominees, and user profiles.
   - Enforces collection ceilings (`VAULT_STATE_LIMITS`), entity ID regex (`validateEntityId`), blob ID regex (`validateBlobId`), and linear-time Base64 verification (`validateBase64Payload`).
7. **API `404` JSON Catch-All & Final Redacted `500` Error Handler.**

---

## 8. Frontend Architecture (`src/`)

- **Root Gate (`src/App.tsx`):** Checks `/api/setup/status` once on mount (if unconfigured, renders `FirstTimeSetupWizard`; once locked, renders `AuthProvider` + `VaultApp`).
- **Auth Context (`src/context/AuthContext.tsx`):** Manages Firebase Google Sign-In state and fetches fresh Bearer ID tokens on demand (never persisted to `localStorage`).
- **Adaptive Repository (`src/store/repository.ts`):** Seamlessly switches between authenticated Cloud SQL REST API mode (`CloudVaultStorage`) and local IndexedDB demo/offline preview mode (`LocalVaultStorage`), plus Elena Vance's realistic cryptographic demo dataset.
- **Modular Views (`src/components/`):**
  - `auth/VaultUnlockScreen.tsx` — Google Sign-In, Master Passphrase PBKDF2 unlock/creation with strength meter, and Demo Mode.
  - `layout/AppShell.tsx` — Responsive sidebar navigation, active persona strip, and dynamic `Check In Now` / red `I Am Alive — Veto & Reset` top-bar action.
  - `vault/` — `VaultDashboard.tsx`, `VaultItemModal.tsx`, `ItemInspectorModal.tsx` (dual Decrypted vs. Raw Ciphertext Zero-Knowledge Proof viewer, safe MIME allowlist forcing `application/octet-stream` for HTML/SVG).
  - `nominees/NomineeRegistry.tsx` — Custodian directory, in-browser 2048-bit RSA-OAEP onboarding, and portable encrypted recovery keyfile download.
  - `policies/PolicyBuilder.tsx` — Inactivity/alert/veto/quorum configuration and per-item routing matrix.
  - `claim/ClaimPortal.tsx` — Nominee proof submission, Shamir share unwrapping, quorum voting, DEK reconstruction, and Public One-Time Burn-After-Read viewer.
  - `audit/AuditAndOutboxView.tsx` — SHA-256 hash-chained audit trail & escalation outbox.
  - `about/AboutGuideView.tsx` — Non-technical About page, visual user flow, feature reference, and step-by-step Owner & Custodian User Guide.
  - `dev/TimeMachineDrawer.tsx` — Collapsible bottom dock for simulating inactivity days (`+7d`, `+30d`) and switching personas.

---

## 9. Protecting Uniqueness & Preventing Unauthorized Cloning (Public Repo Strategy)

Publishing source code builds huge trust for a zero-knowledge vault because users can inspect the client-side cryptography. However, because **any public GitHub repository can technically be cloned**, preventing unauthorized replication requires a **4-layer defense-in-depth strategy**:

1. **Enforceable Source-Available License (`LICENSE`) & Trademark:**
   - The repository's `LICENSE` permits **strictly as-is personal, non-commercial use** and explicitly forbids **commercial hosting, modification, customization, rebranding, or derivative works** without prior written authorization from the author.
   - This gives you legal standing to file **GitHub DMCA takedown notices** and cease-and-desist claims against unauthorized commercial clones or white-labeled forks.
   - Registering the **Aeterna Vault** brand name and logo mark further prevents competitors from impersonating your platform.
2. **Open-Core Architecture (Strongest Technical Moat for Commercial Scale):**
   - Keep the **verifiable zero-knowledge core** (browser crypto, base self-hosted vault, schema) public for maximum cryptographic credibility.
   - Keep **high-value managed cloud services** in a **separate private repository** that only powers your official hosted platform:
     - Automated multi-channel Dead-Man's Switch delivery engine (production Twilio SMS, WhatsApp Business API, automated voice calls, DKIM-signed transactional email escalations).
     - Automated government death-certificate OCR/verification pipelines & notary integrations.
     - Hardware security key attestation (WebAuthn Passkeys / YubiKey), RFC 3161 trusted cryptographic timestamping, and geo-redundant encrypted disaster recovery vaults.
     - Multi-lawyer / family office enterprise billing and compliance dashboards.
3. **Cryptographic Release Provenance (Authenticity Proof):**
   - Sign official releases and container images using **Sigstore Cosign** and GPG-signed Git tags so users can cryptographically verify they are running the authentic author-built release rather than a tampered clone.
4. **Trust & Operational Moat:**
   - For digital legacy vaults, users do not just adopt code—they trust **verified security badges (OpenSSF, OWASP ASVS, SSL Labs A+)**, long-term uptime guarantees, responsive legal/custodian support, and author reputation. Clones cannot copy your verified trust history.

---

## 10. Testing, Verification & Repository Blueprint

### Automated Verification Commands
- `npm test` — Runs all 46+ unit tests via `node:test` + `tsx` covering WebCrypto (`vaultCrypto.test.ts`), Shamir secret sharing (`shamirService.test.ts`), Escalation FSM (`escalationEngine.test.ts`), Payload Validation (`vaultValidation.test.ts`), Scale Utilities (`scaleUtils.test.ts`), Adapter & DDL Parity (`adapter.test.ts`), Setup & Docker Workflows (`setupWorkflow.test.ts`), One-Time Setup Lock (`firstTimeSetup.test.ts`), and Visual Metrics (`visualMetrics.test.ts`).
- `npm run lint` — Strict TypeScript compiler check (`tsc --noEmit`).
- `npm run build` — Production Vite bundle (`dist/`).
- `npm run doctor` — Live read-only environment, `.env` `0600` permission, Firebase config, TLS DB connectivity, 11-table, and 26-index preflight verifier.

### Key Directories
- `server.ts` — Express server entry point
- `src/crypto/` — Pure WebCrypto & Shamir cryptographic primitives
- `src/engine/` — Pure deterministic escalation, quorum & veto state machine
- `src/db/` — Dual-dialect PostgreSQL & MySQL stores, validation & 100K+ scale helpers
- `src/middleware/` — Auth JWT guard, rate limiter & Gzip compression
- `src/server/` — One-time interactive setup engine & lock manager
- `src/components/` — Modular React 19 UI components
- `database/mysql/schema.sql` — MySQL 8.0+ / Oracle HeatWave 100K+ scale DDL
- `scripts/` — `setup.mjs`, `doctor.mjs`, `migrate-mysql-scale.mjs`
- `docs/` — `TECHNICAL_ARCHITECTURE.md`, `SECURITY.md`, `SECURITY_BADGES_TODO.md`, `INSTALLATION.md`, `DATABASE.md`, `API.md`, `USER_GUIDE.md`
