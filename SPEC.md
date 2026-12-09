# PROJECT SPECIFICATION: AETERNA VAULT (Zero-Knowledge Digital Legacy & Conditional Secret Keeper)

## 1. PRODUCT OVERVIEW
Aeterna Vault is a zero-knowledge digital legacy vault, dead-man's switch, and conditional secret management web application. Users store property deeds, wills, passwords, financial records, private notes, and lifetime confessions encrypted client-side. If a user becomes inactive past configurable thresholds, an automated escalation engine dispatches 3 sequential warning alerts to the Owner and a 4th trigger alert to designated Nominees. Nominees verify unavailability with supporting proof and reach a configurable quorum (e.g., 75% or 100%) to cryptographically reconstruct item keys after an Owner Veto Cooling-Off Window.

## 2. SECURITY & CRYPTOGRAPHIC INVARIANTS
1. **Zero-Knowledge Client-Side Encryption:** Plaintext never leaves the browser. All encryption uses WebCrypto (`AES-256-GCM`, `PBKDF2-SHA256` with 600,000 iterations, and `RSA-OAEP` 2048-bit key wrapping).
2. **Shamir's Secret Sharing (`GF(2^8)`):** Each policy-linked item's 256-bit DEK is split into `n` shares with threshold `k` via `shamir-secret-sharing`. Fewer than `k` nominees cannot reconstruct any DEK.
3. **Owner Veto Cooling-Off Window:** Even after quorum approval, a configurable cooling-off window (default 7 days) allows single-click "I Am Alive" veto override, resetting the policy to `ACTIVE` and revoking claims.
4. **Immutable Audit Trail:** Every check-in, policy edit, alert dispatch, proof upload, vote, veto, and release appends an immutable audit record.

## 3. POLICY STATE MACHINE
`ACTIVE` -> `ALERT_1_SENT` -> `ALERT_2_SENT` -> `ALERT_3_SENT` -> `NOMINEE_TRIGGERED` -> `CLAIM_UNDER_REVIEW` -> `VETO_COOLING_WINDOW` -> `RELEASED` (or reset to `ACTIVE` / `FROZEN_VETOED` upon Owner Veto).

## 4. ITEM-LEVEL CONDITIONAL ROUTING
- `SPECIFIC_NOMINEES`: Restricted to selected nominee IDs.
- `ALL_NOMINEES`: Accessible to every verified nominee assigned to the policy.
- `EXTERNAL_RECIPIENTS`: Dispatched to specified external email addresses upon release.
- `PUBLIC_ONE_TIME_LINK`: Hosted on a public confession reveal page with optional `burnAfterRead` self-destruct.
