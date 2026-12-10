# Security & Cryptographic Architecture

Aeterna Vault is engineered around a strict **zero-knowledge client-side security boundary**. Even if the backend server or relational database is compromised, an attacker obtains only opaque ciphertexts, public keys, and high-iteration KDF parameters.

---

## 1. Key Hierarchy

```text
User Master Passphrase (never leaves browser, never stored)
   │
   ├── PBKDF2-SHA256 (600,000 iterations, random 16-byte salt)
   │      ├── Key Encryption Key (KEK) ──► AES-256-GCM wraps 256-bit Master Vault Key (MVK)
   │      └── Auth Verifier Hash       ──► Verified client-side before unwrapping MVK
   │
   └── Master Vault Key (MVK — lives strictly in browser RAM while unlocked)
          │
          └── Wraps per-item 256-bit Data Encryption Keys (DEKs)
                 ├── AES-256-GCM encrypts Item Title (unique 12-byte IV)
                 ├── AES-256-GCM encrypts Item JSON Payload (unique 12-byte IV)
                 └── AES-256-GCM encrypts Binary Document Blob (unique 12-byte IV + SHA-256 digest)
```

- Locking the vault or signing out immediately zeroes/discards the in-memory `masterVaultKeyBytes` React state and clears decrypted items.

---

## 2. Shamir's Secret Sharing & Nominee Custody

When an owner assigns encrypted items to a Release Policy with `N` verified nominees and quorum threshold `K`:

1. Each nominee generates a **2048-bit `RSA-OAEP` (SHA-256)** keypair in-browser during onboarding.
   - Only the nominee's **public key** and fingerprint are needed for share distribution.
   - The nominee's private key is encrypted client-side with their personal recovery passphrase (`PBKDF2` + `AES-256-GCM`) and can be downloaded as a portable JSON recovery keyfile (`AETERNA_NOMINEE_KEYFILE_V1`).
2. For each policy-linked vault item, the browser unwraps the item's 256-bit DEK using the owner's MVK and splits it over `GF(2^8)` using `shamir-secret-sharing` into `N` shares with threshold `K`:
   - `ALL` (100%): `K = N`
   - `PERCENTAGE` (e.g., 75%): `K = Math.ceil((percent / 100) * N)`
   - `CUSTOM_COUNT`: `K = clamp(customCount, 1, N)`
3. Each individual share is encrypted with its assigned nominee's `RSA-OAEP` public key before being persisted to `nominee_key_shares`.
4. **Mathematical Guarantee:** Any subset of `K - 1` shares leaks zero information about the DEK and fails `AES-256-GCM` authentication upon attempted decryption.

---

## 3. Escalation State Machine & Anti-Premature-Release Veto

```text
ACTIVE
  │ (inactivity >= inactivityDays)
  ▼
ALERT_1_SENT ──► ALERT_2_SENT ──► ALERT_3_SENT ──► NOMINEE_TRIGGERED (Alert 4)
  │                 │                 │                     │
  │                 │                 │                     ▼ (Nominee uploads proof + attestation)
  │                 │                 │              CLAIM_UNDER_REVIEW
  │                 │                 │                     │ (K-of-N nominees approve & unwrap shares)
  │                 │                 │                     ▼
  │                 │                 │            VETO_COOLING_WINDOW (default 7 days)
  │                 │                 │                     │ (veto window expires uncontested)
  └─────────────────┴─────────────────┴─────────────────────┼──────────────► RELEASED
                                                            │
         Any Owner Login (Auto Check-In) or Manual Veto ────┴──► ACTIVE (Claims Revoked)
```

- **Automatic Check-In on Login:** Unlocking the vault automatically triggers `applyOwnerVetoOrCheckIn(..., 'AUTO_LOGIN')`, refreshing `lastCheckInAt`, resetting any escalating policies back to `ACTIVE`, revoking pending or cooling-off claims, and appending an `OWNER_LOGIN_AUTO_CHECK_IN` or `OWNER_LOGIN_AUTO_VETO` audit record.
- **Burn-After-Read Public Confessions:** Public one-time links configured with `burnAfterRead: true` permanently overwrite the item's ciphertext and wrapped DEK with `BURNED_AFTER_READ` immediately upon reading.

---

## 4. Server-Side & Browser Security Controls

- **Firebase ID Token Verification (`src/middleware/auth.ts`):** Every `/api/*` endpoint requires a valid `Authorization: Bearer <token>` verified via `firebase-admin/auth`. Tokens are held strictly in browser memory (never in `localStorage`).
- **Tenant Ownership Scoping:** Every SQL query filters explicitly by `owner_uid = req.user.uid`.
- **Zero-Knowledge Payload Validation & Bounds (`src/db/vaultValidation.ts`):** Rejects requests containing forbidden plaintext/secret keys (`plaintext`, `plaintextTitle`, `plaintextPayload`, `secretValue`, `masterPassphrase`, `rawMasterKey`, `privateKey`, `decryptedPrivateKey`) across vault items, nominees, and user profiles; enforces strict entity ID & linear-time Base64 validation; and caps `PUT /api/vault/state` array sizes to prevent payload amplification abuse.
- **Constant-Time Verification (`src/crypto/vaultCrypto.ts`, `src/server/firstTimeSetup.ts`):** Uses constant-time comparison for both master passphrase verification hashes and one-time bootstrap setup tokens.
- **Safe Decrypted File Handling (`ItemInspectorModal.tsx`, `ClaimPortal.tsx`):** Restricts inline browser previews strictly to safe non-script MIME types (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `image/gif`) and forces `application/octet-stream` download-only handling for HTML, SVG, or other active document formats.
- **Redacted Error Handling & Security Headers (`server.ts`):** Enforces `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security` (HTTPS), and `Cache-Control: no-store` on `/api/*`. Malformed JSON, oversized bodies, unknown `/api/*` routes, and server errors always return clean JSON with zero stack traces or server paths.
- **Parameterized Queries:** All PostgreSQL (Drizzle ORM) and MySQL (`?` placeholders, `multipleStatements: false`) queries are fully parameterized to eliminate SQL injection.
- **Tamper-Evident Audit Chain:** Each audit log entry computes `SHA-256(previousHash | actor | action | details | timestamp)` to detect retroactive tampering.

---

## 5. Free Security Certifications & Public Trust Assurance

For early-stage and open-source deployments looking to build strong user trust at **$0 cost**:

1. **OpenSSF Best Practices Badge (Linux Foundation — Free):** Register your GitHub repository at [bestpractices.coreinfrastructure.org](https://www.bestpractices.coreinfrastructure.org/) to earn a publicly verifiable **Passing / Silver / Gold** badge covering cryptography, vulnerability disclosure, and automated testing.
2. **OWASP ASVS Level 2 Self-Attestation (Free):** Publish a versioned OWASP Application Security Verification Standard (ASVS) Level 2 checklist mapped to Aeterna Vault's client-side encryption, auth, and API controls.
3. **Live Verifiable Public Security Grades (Free):**
   - **Let's Encrypt** free automated TLS certificates + **Qualys SSL Labs (`A+`)** test link.
   - **Mozilla HTTP Observatory (`A+`)** and **SecurityHeaders.com (`A+`)** live header grades.
4. **GitHub Supply-Chain & Vulnerability Disclosure (Free for public repos):** Enable **Dependabot alerts**, **CodeQL static analysis**, **Secret Scanning**, and host `/.well-known/security.txt` (RFC 9116).
5. **Cloud Infrastructure Compliance Inheritance (Included with your cloud hosts):** Oracle Cloud Infrastructure (OCI HeatWave MySQL) and Google Cloud / Firebase maintain audited **SOC 2 Type II**, **ISO 27001**, and **PCI-DSS** certifications at the database and hosting layers. *(Note: Formal SOC 2 Type II, ISO 27001, or third-party CREST penetration-test certificates for your own operating organization require paid independent auditors once scaling commercially.)*

---

## 6. Reporting Security Issues

If you discover a security vulnerability, please do not open a public issue with exploit details. Contact the repository maintainers privately with reproduction steps and affected versions so a patch can be coordinated responsibly.
