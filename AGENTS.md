# AETERNA VAULT — Architectural & Cryptographic Guardrails (`AGENTS.md`)

All future edits to this repository MUST preserve the following non-negotiable invariants:

## 1. Zero-Knowledge Client-Side Cryptography
- **Never send plaintext secrets, notes, confessions, titles, tags, or uploaded documents to any server or unencrypted database field.**
- All symmetric encryption MUST use browser/WebCrypto `AES-256-GCM` with freshly generated 12-byte random IVs per encryption operation (`src/crypto/vaultCrypto.ts`).
- Master Vault Keys MUST be derived client-side using `PBKDF2-SHA256` (600,000 iterations) with a random per-vault salt.
- Every Vault Item MUST be encrypted with its own random 256-bit Data Encryption Key (DEK), wrapped with the Owner's Master Key.
- Nominee shares MUST be asymmetrically encrypted with each nominee's `RSA-OAEP` (2048-bit, SHA-256) public key.

## 2. True Shamir Threshold Secret Sharing (`GF(2^8)`)
- DEK splitting and reconstruction MUST use the audited `shamir-secret-sharing` package via `src/crypto/shamirService.ts`.
- Thresholds MUST enforce user-configured quorum policies:
  - `ALL`: `k = n`
  - `PERCENTAGE`: `k = Math.ceil((quorumPercent / 100) * n)`
  - `CUSTOM_COUNT`: `k = clamp(customThreshold, 1, n)`
- Fewer than `k` shares MUST remain mathematically incapable of reconstructing any DEK. Never bypass or mock share reconstruction.

## 3. Deterministic 4-Alert Escalation & Owner Veto Safeguard
- All policy lifecycle transitions MUST flow through `src/engine/escalationEngine.ts`:
  `ACTIVE -> ALERT_1_SENT -> ALERT_2_SENT -> ALERT_3_SENT -> NOMINEE_TRIGGERED -> CLAIM_UNDER_REVIEW -> VETO_COOLING_WINDOW -> RELEASED`
- Any authenticated Owner check-in or "I Am Alive" veto override during Alerts 1–3, `NOMINEE_TRIGGERED`, `CLAIM_UNDER_REVIEW`, or `VETO_COOLING_WINDOW` MUST immediately reset the policy to `ACTIVE` and invalidate pending claims.

## 4. Immutable Audit Trail & Conditional Routing
- Every check-in, vault creation/edit, nominee onboarding, policy update, alert dispatch, proof upload, nominee vote, veto override, and release/burn event MUST append an immutable `AuditLogEntry`.
- Post-release decryption MUST strictly enforce per-item routing rules (`SPECIFIC_NOMINEES`, `ALL_NOMINEES`, `EXTERNAL_RECIPIENTS`, `PUBLIC_ONE_TIME_LINK`) and `burnAfterRead` destruction.

## 5. Module Isolation
- `src/crypto/` — Pure WebCrypto & Shamir cryptographic primitives (zero UI dependencies).
- `src/engine/` — Pure deterministic escalation, quorum, and routing rules (unit-tested with `node:test`).
- `src/store/` — `StorageAdapter` contract & IndexedDB persistence + demo persona seeder.
- `server/` — Production PostgreSQL/MySQL schema (`schema.sql`) and Express REST adapter (`routes.ts`).
