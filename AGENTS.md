# AETERNA VAULT — Architectural, Cryptographic & Documentation Guardrails (`AGENTS.md`)

All future edits, features, refactors, and bug fixes to this repository MUST preserve the following non-negotiable invariants:

## 1. Zero-Knowledge Client-Side Cryptography
- **Never send plaintext secrets, notes, confessions, titles, tags, or uploaded documents to any server or unencrypted database field.**
- All symmetric encryption MUST use browser/WebCrypto `AES-256-GCM` with freshly generated 12-byte random IVs per encryption operation (`src/crypto/vaultCrypto.ts`).
- Master Vault Keys MUST be derived client-side using `PBKDF2-SHA256` (600,000 iterations) with a random per-vault salt and live strictly in browser RAM while unlocked.
- Every Vault Item MUST be encrypted with its own random 256-bit Data Encryption Key (DEK), wrapped with the Owner's Master Key.
- Nominee shares MUST be asymmetrically encrypted with each nominee's `RSA-OAEP` (2048-bit, SHA-256) public key.
- Server-side validation (`src/db/vaultValidation.ts`) MUST reject any payload carrying plaintext leakage fields or missing AES-GCM ciphertext/IV/auth-tag metadata.

## 2. True Shamir Threshold Secret Sharing (`GF(2^8)`)
- DEK splitting and reconstruction MUST use the audited `shamir-secret-sharing` package via `src/crypto/shamirService.ts`.
- Thresholds MUST enforce user-configured quorum policies:
  - `ALL`: `k = n`
  - `PERCENTAGE`: `k = Math.ceil((quorumPercent / 100) * n)`
  - `CUSTOM_COUNT`: `k = clamp(customThreshold, 1, n)`
- Fewer than `k` shares MUST remain mathematically incapable of reconstructing any DEK. Never bypass or mock share reconstruction.

## 3. Deterministic 4-Alert Escalation, Automatic Login Check-In & Owner Veto
- All policy lifecycle transitions MUST flow through `src/engine/escalationEngine.ts`:
  `ACTIVE -> ALERT_1_SENT -> ALERT_2_SENT -> ALERT_3_SENT -> NOMINEE_TRIGGERED -> CLAIM_UNDER_REVIEW -> VETO_COOLING_WINDOW -> RELEASED`
- **Automatic Check-In on Login:** Unlocking an existing vault MUST automatically invoke `applyOwnerVetoOrCheckIn(..., 'AUTO_LOGIN')`, refreshing `lastCheckInAt`, recording `OWNER_LOGIN_AUTO_CHECK_IN` or `OWNER_LOGIN_AUTO_VETO`, and resetting active escalations or claims.
- Any authenticated Owner check-in or "I Am Alive" veto override during Alerts 1–3, `NOMINEE_TRIGGERED`, `CLAIM_UNDER_REVIEW`, or `VETO_COOLING_WINDOW` MUST immediately reset the policy to `ACTIVE` and invalidate pending claims.

## 4. Multi-Device Server Persistence & Dual-Dialect SQL Parity
- All backend `/api/*` routes in `server.ts` MUST verify Firebase Auth Bearer ID tokens via `src/middleware/auth.ts` and scope every query strictly to `owner_uid = req.user.uid`.
- All relational database mutations MUST maintain parity across both supported SQL backends dispatched by `src/db/adapter.ts`:
  - **PostgreSQL / Google Cloud SQL** (`DB_DIALECT=postgresql`, default): `src/db/schema.ts`, `src/db/index.ts`, `src/db/vaultStore.ts`, `src/db/drizzle.config.ts`.
  - **MySQL 8.0+ / Oracle HeatWave MySQL** (`DB_DIALECT=mysql`): `database/mysql/schema.sql`, `src/db/mysqlStore.ts`.
- All SQL queries MUST be parameterized (Drizzle typed builders or `?` placeholders) with sanitized two-layer error handling. Never expose database connection status, hostnames, or raw SQL logs in the application UI.

## 5. Immutable Audit Trail & Conditional Routing
- Every check-in (manual or automatic login), vault creation/edit/deletion, nominee onboarding, policy update, alert dispatch, proof upload, nominee vote, veto override, and release/burn event MUST append a SHA-256 hash-chained `AuditLogEntry`.
- Post-release decryption MUST strictly enforce per-item routing rules (`SPECIFIC_NOMINEES`, `ALL_NOMINEES`, `EXTERNAL_RECIPIENTS`, `PUBLIC_ONE_TIME_LINK`) and `burnAfterRead` ciphertext destruction.

## 6. Module Isolation
- `src/crypto/` — Pure WebCrypto & Shamir cryptographic primitives (zero UI dependencies).
- `src/engine/` — Pure deterministic escalation, quorum, check-in/veto, and routing rules (unit-tested with `node:test`).
- `src/db/` — Dual-dialect PostgreSQL (Drizzle ORM) and MySQL / HeatWave stores, dialect adapter, and zero-knowledge payload validators.
- `src/middleware/` & `src/lib/` — Firebase Auth client/admin SDKs and Bearer token verification middleware.
- `src/store/` — `StorageAdapter` contract, `CloudApiRepository`, `IndexedDBRepository`, `AdaptiveVaultRepository`, and Sample Vault seeder.
- `server.ts` — Full-stack Express server mounting authenticated `/api/*` routes and Vite/production static serving.
- `database/mysql/schema.sql` & `scripts/setup.mjs` — MySQL / Oracle HeatWave DDL and interactive installation wizard.

## 7. Mandatory Documentation Maintenance Policy (REQUIRED ON EVERY CHANGE)
**Every code change, feature addition, schema change, UI update, security enhancement, or bug fix MUST update all affected documentation files in the same turn before completion:**

| Change Type | Required Documentation Updates |
| :--- | :--- |
| Any feature, fix, UX, or architectural change | `CHANGELOG.md` (add entry under latest/unreleased version) & `README.md` (if capabilities, scripts, or structure changed) |
| Crypto, auth, escalation, veto, or routing changes | `docs/SECURITY.md` & `SPEC.md` |
| Database tables, columns, dialects, or env vars | `docs/DATABASE.md`, `docs/INSTALLATION.md`, `.env.example`, and both PostgreSQL & MySQL schemas |
| New or modified `/api/*` endpoints or validations | `docs/API.md` |
| End-user workflows, UI screens, or controls | `docs/USER_GUIDE.md` |
| Setup wizard, scripts, dependencies, or deployment steps | `docs/INSTALLATION.md`, `README.md`, and `CONTRIBUTING.md` |

Do not consider any task complete until code, unit tests (`npm test`), TypeScript checks (`npm run lint`), production build (`npm run build`), and applicable documentation are all synchronized.
