# PROJECT SPECIFICATION: AETERNA VAULT (Zero-Knowledge Digital Legacy & Conditional Secret Keeper)

## 1. PRODUCT OVERVIEW
Aeterna Vault is a zero-knowledge digital legacy vault, dead-man's switch, and conditional secret management web application. Users store property deeds, wills, passwords, financial records, private notes, and lifetime confessions encrypted client-side. If a user becomes inactive past configurable thresholds, an automated escalation engine dispatches 3 sequential warning alerts to the Owner and a 4th trigger alert to designated Nominees. Nominees verify unavailability with supporting proof and reach a configurable quorum (e.g., 75% or 100%) to cryptographically reconstruct item keys after an Owner Veto Cooling-Off Window.

## 2. SECURITY & CRYPTOGRAPHIC INVARIANTS
1. **Zero-Knowledge Client-Side Encryption:** Plaintext never leaves the browser. All encryption uses WebCrypto (`AES-256-GCM`, `PBKDF2-SHA256` with 600,000 iterations, and `RSA-OAEP` 2048-bit key wrapping). Server APIs reject any payload containing unencrypted plaintext fields.
2. **Shamir's Secret Sharing (`GF(2^8)`):** Each policy-linked item's 256-bit DEK is split into `n` shares with threshold `k` via `shamir-secret-sharing`. Fewer than `k` nominees cannot reconstruct any DEK.
3. **Automatic Login Check-In & Owner Veto Cooling-Off Window:** Unlocking an existing vault automatically records an owner liveness check-in (`OWNER_LOGIN_AUTO_CHECK_IN` / `OWNER_LOGIN_AUTO_VETO`). Even after quorum approval, a configurable cooling-off window (default 7 days) allows single-click "I Am Alive" veto override, resetting the policy to `ACTIVE` and revoking claims.
4. **Immutable Audit Trail:** Every check-in, policy edit, alert dispatch, proof upload, vote, veto, and release appends a SHA-256 hash-chained audit record.

## 3. POLICY STATE MACHINE
`ACTIVE` -> `ALERT_1_SENT` -> `ALERT_2_SENT` -> `ALERT_3_SENT` -> `NOMINEE_TRIGGERED` -> `CLAIM_UNDER_REVIEW` -> `VETO_COOLING_WINDOW` -> `RELEASED` (or reset to `ACTIVE` upon Owner Veto / automatic login check-in).

## 4. ITEM-LEVEL CONDITIONAL ROUTING
- `SPECIFIC_NOMINEES`: Restricted to selected nominee IDs.
- `ALL_NOMINEES`: Accessible to every verified nominee assigned to the policy.
- `EXTERNAL_RECIPIENTS`: Dispatched to specified external email addresses upon release.
- `PUBLIC_ONE_TIME_LINK`: Hosted on a public confession reveal page with optional `burnAfterRead` cryptographic destruction.

## 5. AUTHENTICATION & 100K+ SCALE MULTI-DEVICE PERSISTENCE
- **Identity & Access:** Google Sign-In via Firebase Authentication (`signInWithPopup`) with in-memory Bearer ID tokens verified server-side by `firebase-admin` (`src/middleware/auth.ts`), protected by sliding-window API rate limiting and Gzip JSON response compression (`src/middleware/rateLimit.ts`).
- **Dual-Dialect High-Scale SQL Storage (`src/db/adapter.ts`):**
  - **PostgreSQL / Google Cloud SQL (Default):** 11 normalized multi-tenant tables with 26 composite indexes (`src/db/schema.ts`), tuned `pg.Pool` (`src/db/index.ts`), differential chunked upserts, and `BYTEA` binary blob storage (`src/db/vaultStore.ts`).
  - **MySQL 8.0+ / Oracle HeatWave MySQL (`DB_DIALECT=mysql`):** Full parity 11-table `InnoDB` (`ROW_FORMAT=DYNAMIC`, `utf8mb4`) schema with 26 composite indexes (`database/mysql/schema.sql`), differential 200-row batched upserts, append-only audit/notification ledgers, `LONGBLOB` raw binary storage (25% smaller than Base64), bounded reads, pagination, atomic `POST /api/vault/checkin`, and graceful pool shutdown (`src/db/mysqlStore.ts`, `npm run db:optimize:mysql`).
- **Local Preview Mode:** Unauthenticated visitors can explore the pre-configured Sample Vault locally via IndexedDB without compromising multi-device cloud accounts.

## 6. ENTERPRISE UI & VERIFICATION EXPERIENCE
- Pure-white institutional design system with crisp slate borders, clear typographic hierarchy, passphrase entropy meter, policy coverage rings, and responsive desktop/mobile navigation.
- Built-in Escalation Time-Machine and Persona Switcher (`Vault Owner`, individual `Nominees`, and `Public Viewer`) for full lifecycle verification.

## 7. CONTINUOUS DOCUMENTATION REQUIREMENT
Every change, feature, or improvement must keep `README.md`, `CHANGELOG.md`, `SPEC.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `docs/*` (`INSTALLATION.md`, `USER_GUIDE.md`, `DATABASE.md`, `SECURITY.md`, `API.md`) synchronized with the live codebase.
