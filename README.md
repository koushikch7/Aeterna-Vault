# Aeterna Vault

**Zero-Knowledge Digital Legacy Vault, Dead-Man's Switch, and Conditional Secret Keeper**

Aeterna Vault safeguards critical personal and estate assets—property deeds, wills, hardware wallet recovery seeds, credentials, private letters, and lifetime confessions—using end-to-end browser cryptography. Plaintext secrets, titles, notes, and uploaded files **never** leave the user's browser. When a vault owner becomes inactive past configurable thresholds, a deterministic 4-stage escalation engine alerts the owner, notifies designated nominees, enforces cryptographic **Shamir's Secret Sharing** quorum recovery, and protects against premature release with an **Owner Veto Cooling-Off Window**.

---

## Core Capabilities

- **True Zero-Knowledge Encryption (Client-Side WebCrypto)**
  - Master Key derivation via `PBKDF2-SHA256` (600,000 iterations) in browser RAM.
  - Unique 256-bit `AES-256-GCM` Data Encryption Key (DEK) and random 12-byte IV per vault record and binary document.
  - Server-side validation rejects any unencrypted plaintext fields before storage.
- **Cryptographic Threshold Custody (Shamir's Secret Sharing in GF(2^8))**
  - Splits every policy-linked item's DEK into `N` shares with threshold `K` (`100%`, `75%`, or custom `K-of-N`).
  - Wraps each nominee's share with their 2048-bit `RSA-OAEP` public key. Fewer than `K` nominees cannot mathematically reconstruct any key.
- **Automated 4-Alert Escalation & Owner Veto**
  - Three owner warning alerts precede a 4th nominee trigger alert.
  - **Automatic Check-In on Login**: Unlocking the vault automatically records an owner liveness check-in and vetoes/resets any active inactivity alerts or pending claims.
  - Configurable **Owner Veto Cooling-Off Window** (default 7 days) even after nominee proof upload and quorum approval.
- **Conditional Asset Routing & Burn-After-Read**
  - Route items to specific nominees, all nominees, external email recipients, or one-time public confession links that cryptographically destroy ciphertext after first read.
- **Multi-Device Server Persistence (Dual SQL Dialect Support)**
  - Google Sign-In (Firebase Authentication) with server-verified Bearer ID tokens.
  - **PostgreSQL** (default — Google Cloud SQL / PostgreSQL 15+ via Drizzle ORM).
  - **MySQL 8.0+ & Oracle HeatWave MySQL** (selectable during setup via `DB_DIALECT=mysql` and `npm run setup`).
- **Tamper-Evident Audit Trail & Interactive Time-Machine**
  - SHA-256 chained audit log covering every check-in, edit, alert dispatch, proof upload, nominee vote, and veto event.
  - Built-in Escalation Time-Machine and Persona Switcher (`Vault Owner`, individual `Nominees`, and `Public Viewer`) for end-to-end verification.

---

## Architecture Overview

```text
+-----------------------------------------------------------------------------+
|                        Browser (Zero-Knowledge Boundary)                    |
|                                                                             |
|  Master Passphrase -> PBKDF2-SHA256 (600k) -> Master Vault Key (RAM only)   |
|  Vault Records & PDFs -> Unique AES-256-GCM DEK -> Ciphertext + IV + Tag    |
|  Policy DEKs -> Shamir GF(2^8) K-of-N -> RSA-OAEP 2048 Wrapped Shares       |
+------------------------------------+----------------------------------------+
                                     | HTTPS + Authorization: Bearer <ID Token>
                                     | (Ciphertext, IVs, Wrapped DEKs & Shares ONLY)
                                     v
+-----------------------------------------------------------------------------+
|                    Express API Server (`server.ts`)                         |
|                                                                             |
|  Firebase Admin Token Verification (`src/middleware/auth.ts`)               |
|  Zero-Knowledge Payload Validation (`src/db/vaultValidation.ts`)            |
|  Dual-Dialect Data Adapter (`src/db/adapter.ts`)                            |
+----------------------+----------------------------------+-------------------+
                       |                                  |
     DB_DIALECT=postgresql (default)              DB_DIALECT=mysql
                       |                                  |
                       v                                  v
     +-----------------------------------+   +--------------------------------+
     | PostgreSQL / Google Cloud SQL     |   | MySQL 8.0+ / Oracle HeatWave   |
     | Drizzle ORM + `pg` Pool           |   | Parameterized SQL + TLS Pool   |
     | (`src/db/schema.ts`)              |   | (`database/mysql/schema.sql`)  |
     +-----------------------------------+   +--------------------------------+
```

---

## Quick Start

### Option 1: One-Command Hands-Free Installer (Recommended)

Run the automated installer to verify Node.js, install dependencies, configure PostgreSQL or MySQL 8.0+ / Oracle HeatWave MySQL, apply the 100K+ scale schema & indexes, and verify live connectivity:

```bash
# Guided interactive bootstrap (masked password prompts)
./install.sh

# Fully hands-free / CI bootstrap using existing .env or environment variables
./install.sh --yes

# Fully hands-free Oracle HeatWave / MySQL setup + production build
MYSQL_PASSWORD="STRONG_UNIQUE_PASSWORD" ./install.sh --yes \
  --dialect=mysql --host=10.0.1.25 --port=3306 \
  --database=aeterna_vault --user=aeterna_app --ssl-mode=REQUIRED --build
```

Verify your environment, `.env` file permissions, Firebase config, TLS database connectivity, 11 tables, and 26 composite indexes at any time:

```bash
npm run doctor
```

### Option 2: Docker & Docker Compose (Zero Local Setup)

```bash
# Run against an external Oracle HeatWave MySQL or Cloud SQL database defined in .env
docker compose up -d --build

# Or spin up a complete local stack with MySQL 8.4 (auto-loads database/mysql/schema.sql)
docker compose --profile local-mysql up -d --build

# Or spin up a complete local stack with PostgreSQL 16
docker compose --profile local-postgres up -d --build
```

### Option 3: First-Time Interactive Web Setup Wizard (`/setup` — Strict One-Time Only)

On a freshly deployed, unconfigured server (no `.env` database configured and no `.aeterna-setup.lock` file), starting `npm run dev` or `npm start` prints a cryptographically random 256-bit **One-Time Bootstrap Token** to the server console (valid for 30 minutes, auto-locks after 5 invalid attempts) and opens the guided 4-step **First-Time Interactive Setup Wizard** in the browser at `/setup`:

1. **Preflight & Access:** Verifies Node.js runtime, Firebase config, and the console-printed one-time token (`X-Setup-Token`).
2. **Database Engine & Connection:** Configure MySQL 8.0+ / Oracle HeatWave MySQL or PostgreSQL 15+ / Cloud SQL with live TLS **Test Connection** (cloud metadata SSRF endpoints blocked).
3. **Production Scale Defaults:** Tune connection pool ceiling (`25`), API rate limit (`180 req/min`), and auto-initialize all 11 tables + 26 composite indexes.
4. **Apply & Permanently Seal:** Atomically writes `.env` (`0600`) and `.aeterna-setup.lock` (`0600`, SHA-256 sealed), purges the bootstrap token from RAM, and permanently removes the web installer.

> **Never Shows Up Again:** Once setup completes (or on any already-configured deployment, which auto-seals `.aeterna-setup.lock` on boot), `/setup` immediately redirects (`302`) to `/`, all mutating `/api/setup/*` routes return `404 Not Found`, and `/api/setup/status` returns only `{ "initialized": true }` with zero server fingerprinting. Future database migrations are strictly CLI-only via `npm run setup -- --reconfigure`.

### Option 4: Manual Step-by-Step CLI Setup

```bash
npm install
npm run setup              # Interactive CLI wizard (pass --reconfigure to update an existing install)
npm run doctor             # Preflight & live DB schema/index check
npm run dev                # Start Express API + Vite SPA on http://localhost:3000
```

> **Firebase Authentication:** Place your Firebase web configuration in `firebase-applet-config.json` at the repository root with Google Sign-In enabled. See [docs/INSTALLATION.md](docs/INSTALLATION.md) for complete setup instructions.

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `./install.sh` / `npm run install:quick` | One-command interactive or hands-free (`--yes`) bootstrap: dependencies, `.env`, schema, scale optimization & preflight check |
| `npm run setup` | Interactive & hands-free (`--yes`, `--dry-run`) setup wizard for PostgreSQL or MySQL / Oracle HeatWave MySQL |
| `npm run doctor` | Read-only preflight verifier checking Node.js, `.env` permissions, Firebase config, license files, live TLS DB connection, 11 tables & 26 composite indexes |
| `npm run verify:license` | Verifies `LICENSE`, `NOTICE`, `SECURITY.md`, `/.well-known/security.txt`, and `package.json` authorship integrity |
| `npm run db:optimize:mysql` | Idempotently upgrades an existing MySQL / HeatWave database with 26 composite indexes, `ROW_FORMAT=DYNAMIC`, `sync_version`, and binary `LONGBLOB` storage |
| `npm run dev` | Starts the full-stack Express + Vite development server on port `3000` |
| `npm run build` | Builds the production frontend bundle into `dist/` |
| `npm start` | Starts the production Express server (`server.ts`) |
| `npm test` | Runs the complete unit test suite (`node:test` via `tsx`) |
| `npm run lint` | Runs strict TypeScript type-checking (`tsc --noEmit`) |
| `npm run clean` | Removes build output artifacts (`dist/`) |

---

## Project Structure

```text
.
├── database/
│   └── mysql/
│       └── schema.sql            # MySQL 8.0+ & Oracle HeatWave MySQL 100K+ scale DDL (11 tables, 26 indexes)
├── docs/
│   ├── API.md                    # Authenticated REST API specification (pagination, check-in, compression, rate limits)
│   ├── DATABASE.md               # 100K+ scale architecture, composite index map & dual-dialect reference
│   ├── INSTALLATION.md           # Full installation, HeatWave, Cloud SQL, scale migration & GitHub guide
│   ├── SECURITY.md               # Cryptography, Shamir custody & threat model
│   ├── SECURITY_BADGES_TODO.md   # Step-by-step free security badges & trust certifications guide
│   ├── TECHNICAL_ARCHITECTURE.md # End-to-end low-level to high-level developer & architect blueprint
│   └── USER_GUIDE.md             # End-to-end Owner, Nominee & Public Viewer handbook
├── scripts/
│   ├── doctor.mjs                # Read-only preflight diagnostics (Node, .env, Firebase, live DB & 26 indexes)
│   ├── migrate-mysql-scale.mjs   # Idempotent in-place MySQL / HeatWave 100K+ scale optimization script
│   └── setup.mjs                 # Interactive & hands-free (--yes) CLI setup wizard (PostgreSQL & MySQL)
├── Dockerfile                    # Multi-stage Node 22 Alpine non-root container image with healthcheck
├── docker-compose.yml            # External DB + optional local-mysql / local-postgres container stacks
├── install.sh                    # One-command hands-free bootstrap installer
├── LICENSE                       # Source-Available Personal-Use License (commercial/custom use requires approval)
├── server.ts                     # Express full-stack server with Gzip, rate limiting & graceful pool shutdown
├── src/
│   ├── components/               # Modular React 19 + Tailwind CSS v4 enterprise UI
│   │   ├── about/                # Non-technical About Us, 4-step user flow & interactive User Guide
│   │   ├── audit/                # Tamper-evident audit log & alert outbox
│   │   ├── auth/                 # Google Sign-In + Zero-knowledge unlock/create screen
│   │   ├── claim/                # Nominee proof upload, quorum voting & public reveal portal
│   │   ├── dev/                  # Escalation Time-Machine & persona switcher drawer
│   │   ├── layout/               # Application shell, sidebar & check-in/veto header
│   │   ├── nominees/             # Custodian registry, RSA-OAEP onboarding & keyfile export
│   │   ├── policies/             # Release policy builder & item routing matrix
│   │   ├── setup/                # First-time-only interactive web setup wizard & permanent lock view
│   │   ├── vault/                # Encrypted asset dashboard, CRUD modal & ciphertext inspector
│   │   └── visuals/              # Custom infographics, rings, avatars & motion primitives
│   ├── config/
│   │   └── defaults.ts           # Centralized OWASP, policy, pool & rate-limit defaults
│   ├── context/
│   │   └── AuthContext.tsx       # Firebase Auth Google Sign-In provider (in-memory tokens)
│   ├── crypto/                   # WebCrypto AES-256-GCM, PBKDF2-600k, RSA-OAEP & Shamir GF(2^8)
│   ├── db/
│   │   ├── adapter.ts            # Dual-dialect runtime dispatcher (postgresql | mysql)
│   │   ├── drizzle.config.ts     # Drizzle Kit PostgreSQL migration config
│   │   ├── index.ts              # Tuned PostgreSQL lazy pg.Pool + Drizzle ORM instance
│   │   ├── mysqlStore.ts         # High-scale MySQL / HeatWave store (batched upserts, binary blobs, TLS pool)
│   │   ├── scaleUtils.ts         # Batch chunking, pagination clamping & binary blob encoding helpers
│   │   ├── schema.ts             # Drizzle ORM PostgreSQL 11-table schema with 26 composite indexes
│   │   ├── vaultStore.ts         # High-scale PostgreSQL Drizzle store (batched upserts, bytea blobs)
│   │   └── vaultValidation.ts    # Server-side zero-knowledge & CRUD payload validators
│   ├── engine/
│   │   └── escalationEngine.ts   # Deterministic 4-alert escalation, quorum & veto state machine
│   ├── lib/                      # Firebase Client & Admin SDK initialization
│   ├── middleware/
│   │   ├── auth.ts               # Express Firebase ID token Bearer verification middleware
│   │   └── rateLimit.ts          # Sliding-window API rate limiter & Gzip JSON compression middleware
│   ├── server/
│   │   └── firstTimeSetup.ts     # One-time setup lock, timing-safe bootstrap token & DB handshake engine
│   ├── store/
│   │   └── repository.ts         # Adaptive Cloud API + IndexedDB local preview repository
│   └── types/
│       └── vault.ts              # Shared TypeScript domain contracts
├── AGENTS.md                     # Architectural, cryptographic & documentation guardrails
├── CHANGELOG.md                  # Release history (updated on every change)
├── CONTRIBUTING.md               # Contribution, testing & documentation standards
├── SPEC.md                       # Master product & cryptographic specification
└── .env.example                  # Environment & pool tuning configuration template
```

---

## Documentation Index

- **[End-to-End Technical Architecture](docs/TECHNICAL_ARCHITECTURE.md)** — Complete low-level to high-level developer & architect guide covering cryptography, 11-table SQL internals, middleware pipeline, frontend flow, scalability, and anti-cloning strategy.
- **[OWASP ASVS Level 2 Self-Attestation](docs/OWASP_ASVS_L2_ATTESTATION.md)** — Control-by-control verification matrix mapping Aeterna Vault to OWASP ASVS v4.0.3 Level 2.
- **[Security Badges & Trust Certifications To-Do](docs/SECURITY_BADGES_TODO.md)** — Step-by-step free checklist to earn OpenSSF Best Practices, SSL Labs A+, Mozilla HTTP Observatory A+, and Sigstore signed releases.
- **[Security Policy](SECURITY.md)** & **[Security Architecture](docs/SECURITY.md)** — Vulnerability disclosure process, key hierarchy, Shamir custody, and server invariants.
- **[Installation & Setup Guide](docs/INSTALLATION.md)** — Local setup, PostgreSQL, MySQL 8.0, Oracle HeatWave MySQL (OCI), Firebase Auth, production deployment, and GitHub publishing.
- **[User & Custodian Guide](docs/USER_GUIDE.md)** — End-to-end walkthrough for Vault Owners, Nominees, External Recipients, automatic login check-in, and the Escalation Time-Machine.
- **[Database Architecture Guide](docs/DATABASE.md)** — Dual-dialect design, 11-table relational data dictionary, multi-tenant composite primary keys, and migration workflows.
- **[REST API Reference](docs/API.md)** — All authenticated `/api/*` endpoints, schemas, and status codes.
- **[License](LICENSE)** & **[Legal Notice](NOTICE)** — Source-available personal-use terms and author attribution notice.
- **[Changelog](CHANGELOG.md)** & **[Contributing](CONTRIBUTING.md)** — Release history and development standards.

> **Documentation Maintenance Policy:** Per `AGENTS.md` Section 7, every feature, improvement, schema change, API update, or bug fix must update `CHANGELOG.md` and all affected guides in the same change.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Motion, Lucide React
- **Cryptography:** WebCrypto API (`PBKDF2-SHA256`, `AES-256-GCM`, `RSA-OAEP-2048`, `SHA-256`), `shamir-secret-sharing` (`GF(2^8)`)
- **Backend:** Node.js 22+, Express 4, Firebase Admin SDK
- **Databases:** PostgreSQL 15+ / Google Cloud SQL (Drizzle ORM + `pg`) and MySQL 8.0+ / Oracle HeatWave MySQL (parameterized TLS pool)
- **Testing:** Node built-in test runner (`node:test` + `tsx`)

---

## License

Copyright (c) 2026 **Koushik Chalasani** (`koushik.ch7@gmail.com`). All rights reserved.

This project is released under the **[Aeterna Vault Source-Available Personal-Use License](LICENSE)**:
- **Permitted:** Viewing, auditing, and running Aeterna Vault **strictly as-is (unmodified) for personal, private, non-commercial use**.
- **Prior Written Approval Mandatory:** Any **commercial use, SaaS hosting, customization, modification, white-labeling, or redistribution** requires express prior written authorization from the author (`koushik.ch7@gmail.com`).
