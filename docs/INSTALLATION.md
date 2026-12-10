# Installation & Setup Guide

This guide covers installing, configuring, and running **Aeterna Vault** locally, in self-hosted environments (with **PostgreSQL** or **MySQL 8.0+ / Oracle HeatWave MySQL**), and pushing your repository to GitHub.

---

## 1. Prerequisites

- **Node.js** `20.19+` or `22.x` LTS
- **npm** `10+`
- **Firebase Project** with **Google Sign-In** enabled under Firebase Authentication
- **Relational Database** (choose one):
  - **PostgreSQL 15+** (Google Cloud SQL for PostgreSQL, Neon, RDS, or local PostgreSQL), **OR**
  - **MySQL 8.0+** / **Oracle Cloud Infrastructure (OCI) HeatWave MySQL**

---

## 2. Clone or Export the Repository

```bash
git clone https://github.com/<your-org-or-username>/aeterna-vault.git
cd aeterna-vault
npm install
```

*(If exporting from Google AI Studio, download/sync the project workspace and run `npm install` inside the project root.)*

---

## 3. Configure Firebase Authentication

Aeterna Vault uses Firebase Authentication (Google Sign-In) to authenticate API requests across devices while keeping vault encryption keys strictly inside the browser.

1. Create or select a project in the [Firebase Console](https://console.firebase.google.com/).
2. Navigate to **Authentication -> Sign-in method** and enable **Google**.
3. Under **Authentication -> Settings -> Authorized domains**, add your application domain (`localhost` is authorized by default for local development).
4. Register a Web App in **Project Settings -> Your apps** and create `firebase-applet-config.json` in the repository root:

```json
{
  "projectId": "your-firebase-project-id",
  "appId": "1:000000000000:web:xxxxxxxxxxxx",
  "apiKey": "your-public-firebase-web-api-key",
  "authDomain": "your-firebase-project-id.firebaseapp.com",
  "storageBucket": "your-firebase-project-id.firebasestorage.app",
  "messagingSenderId": "000000000000"
}
```

> **Note:** On the backend, `firebase-admin` verifies incoming Firebase ID tokens using `projectId` from `firebase-applet-config.json`. Ensure your deployment environment has outbound HTTPS access to Google's public JWKS keys (`https://www.googleapis.com/robot/v1/metadata/x509/...`).

---

## 4. First-Time Interactive Setup & Hands-Free Install

Aeterna Vault supports **four installation paths**, all protected by a shared **First-Time Setup Lock (`.aeterna-setup.lock`)** so an initialized deployment cannot be accidentally or maliciously reconfigured over the web.

### Option 1: First-Time Interactive Web Setup Wizard (`/setup` — Strict One-Time Only)

Ideal for freshly deployed servers where you prefer a guided browser wizard:

1. Start Aeterna Vault on a fresh host with no `.env` database configured yet (`npm run dev` or `NODE_ENV=production npm start`).
2. The server automatically generates a 256-bit **One-Time Setup Token** in RAM (valid for **30 minutes**, permanently locked after **5 failed attempts**) and prints it to the server terminal only:
   ```text
   ====================================================================
    Aeterna Vault — First-Time Interactive Setup Active (One-Time Only)
    Setup URL:   http://localhost:3000/setup
    Setup Token: <64-character-hex-token>
    Expires in:  30 minutes (locks permanently after 5 failed attempts)
   ====================================================================
   ```
3. Open `http://localhost:3000/setup` (or `/` on a fresh install) to step through the 4-stage wizard:
   - **01. Preflight & Access:** Validates Node.js runtime, Firebase config, and the console-printed `X-Setup-Token`.
   - **02. Database Connection:** Select **MySQL 8.0+ / Oracle HeatWave MySQL** or **PostgreSQL 15+ / Cloud SQL**, enter connection details, and run a live TLS **Test Connection** (same-origin CSRF checked, cloud metadata SSRF endpoints blocked).
   - **03. Scale Defaults:** Review 100K+ connection pool limits (`25`), API rate limit (`180 req/min`), and auto-schema creation.
   - **04. Review & Seal:** Atomically writes `.env` (`0600`), initializes all 11 tables + 26 composite indexes, writes `.aeterna-setup.lock` (`0600`), purges the bootstrap token from RAM, and permanently hides the web installer.

> **Never Shows Up Again:** Once setup completes (or automatically on boot for any already-configured deployment via `.aeterna-setup.lock`), visiting `/setup` immediately redirects (`302`) to `/`, all mutating `/api/setup/*` routes return `404 Not Found`, and `/api/setup/status` returns strictly `{ "initialized": true }` with zero server fingerprinting. Future reconfiguration is exclusively CLI-based via `npm run setup -- --reconfigure`.

### Option 2: One-Command CLI Installer (`./install.sh`)

```bash
# Interactive guided CLI install (masked secret entry, schema init, scale optimization, doctor verification)
./install.sh

# Hands-free install using existing .env or exported environment variables
./install.sh --yes

# Fully automated Oracle HeatWave / MySQL setup + production build + unit tests
MYSQL_PASSWORD="STRONG_UNIQUE_PASSWORD" ./install.sh --yes \
  --dialect=mysql \
  --host=10.0.1.25 \
  --port=3306 \
  --database=aeterna_vault \
  --user=aeterna_app \
  --ssl-mode=REQUIRED \
  --build \
  --test

# Safe dry-run validation (never writes .env or modifies database)
./install.sh --yes --skip-install --dry-run

# Explicitly update an already-locked installation from the terminal
./install.sh --reconfigure
```

### Option 3: Direct Setup Wizard (`npm run setup`)

Run the setup wizard directly if dependencies are already installed:

```bash
# First-time interactive mode (PostgreSQL or MySQL / Oracle HeatWave)
npm run setup

# Non-interactive CI mode
MYSQL_PASSWORD="STRONG_UNIQUE_PASSWORD" npm run setup -- --yes \
  --dialect=mysql --host=10.0.1.25 --database=aeterna_vault --user=aeterna_app

# Reconfigure an already-locked server
npm run setup -- --reconfigure

# Dry-run config verification
npm run setup -- --yes --dry-run
```

### Option 4: Docker & Docker Compose (Zero Local Setup)

```bash
# Connect containerized Aeterna Vault to your OCI HeatWave MySQL or Cloud SQL instance via .env
docker compose up -d --build

# Local self-contained stack with MySQL 8.4 (automatically applies database/mysql/schema.sql)
docker compose --profile local-mysql up -d --build

# Local self-contained stack with PostgreSQL 16
docker compose --profile local-postgres up -d --build
```

The container image (`Dockerfile`) runs as the non-root `node` user on port `3000` with a built-in HTTP `HEALTHCHECK`, and `.dockerignore` ensures local `.env` and `.aeterna-setup.lock` files are never copied into Docker layers.

### Preflight Verification (`npm run doctor`)

Verify Node.js version, `.env` file permissions (`0600`), Firebase configuration, live TLS database connectivity, all 11 tables, `ROW_FORMAT=DYNAMIC`, `sync_version`, binary `ciphertext_bin`, and all 26 composite indexes in one read-only command:

```bash
npm run doctor
```

Or follow the manual steps for your chosen engine below.

---

### Option A: PostgreSQL / Google Cloud SQL (Default)

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set `DB_DIALECT="postgresql"` and fill in your PostgreSQL credentials:
   ```dotenv
   PORT="3000"
   APP_URL="http://localhost:3000"
   DB_DIALECT="postgresql"

   SQL_HOST="localhost"
   SQL_DB_NAME="aeterna_vault"
   SQL_USER="aeterna_app"
   SQL_PASSWORD="your-app-password"

   SQL_ADMIN_USER="aeterna_admin"
   SQL_ADMIN_PASSWORD="your-admin-password"
   ```
   *(For Google Cloud SQL via Cloud SQL Auth Proxy, set `SQL_HOST` to the Unix domain socket directory, e.g., `/cloudsql/project:region:instance`.)*

3. Push the Drizzle ORM schema (`src/db/schema.ts`):
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```

---

### Option B: MySQL 8.0+ & Oracle HeatWave MySQL

Aeterna Vault natively supports MySQL 8.0+ and **Oracle HeatWave MySQL** via `src/db/mysqlStore.ts` and `database/mysql/schema.sql`.

#### Step 1: Install the MySQL Node.js Driver

In self-hosted MySQL deployments, install the runtime MySQL client package:

```bash
npm install mysql2
```

*(If you run `npm run setup -- --dialect=mysql` and choose to apply the schema, the setup script installs this automatically.)*

#### Step 2: Provision Database & Least-Privilege User

Connect to your MySQL 8.0+ or Oracle HeatWave MySQL instance (for OCI HeatWave, connect via your VCN Bastion, VPN, or private subnet compute host) and create the database and application user:

```sql
CREATE DATABASE IF NOT EXISTS aeterna_vault
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'aeterna_app'@'%' IDENTIFIED BY 'STRONG_UNIQUE_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON aeterna_vault.* TO 'aeterna_app'@'%';
FLUSH PRIVILEGES;
```

#### Step 3: Apply the MySQL Schema

```bash
mysql --ssl-mode=REQUIRED \
  -h <your-heatwave-or-mysql-host> \
  -P 3306 \
  -u <admin-user> \
  -p aeterna_vault < database/mysql/schema.sql
```

Verify all 11 tables were created:

```sql
USE aeterna_vault;
SHOW TABLES;
```

Expected tables:
`audit_logs`, `claims`, `encrypted_blobs`, `nominee_key_shares`, `nominee_votes`, `nominees`, `notifications`, `policy_item_rules`, `release_policies`, `users`, `vault_items`.

#### Step 4: Configure `.env` for MySQL / Oracle HeatWave

```dotenv
PORT="3000"
APP_URL="http://localhost:3000"
DB_DIALECT="mysql"

MYSQL_HOST="10.0.1.25"
MYSQL_PORT="3306"
MYSQL_DATABASE="aeterna_vault"
MYSQL_USER="aeterna_app"
MYSQL_PASSWORD="STRONG_UNIQUE_PASSWORD"

# Oracle HeatWave MySQL requires TLS by default:
# Use REQUIRED, or VERIFY_CA / VERIFY_IDENTITY with the OCI CA bundle path
MYSQL_SSL_MODE="REQUIRED"
MYSQL_SSL_CA_PATH=""

# Optional 100K+ Scale Connection Pool & Burst Protection Tuning
MYSQL_POOL_LIMIT="25"
MYSQL_QUEUE_LIMIT="200"
MYSQL_MAX_IDLE="10"
MYSQL_IDLE_TIMEOUT_MS="60000"
MYSQL_CONNECT_TIMEOUT_MS="15000"
API_RATE_LIMIT_PER_MIN="180"
```

If you are upgrading an existing MySQL / Oracle HeatWave database created with an earlier release, run the idempotent scale migration script to add all 26 composite indexes, `ROW_FORMAT=DYNAMIC`, `sync_version`, and raw binary `LONGBLOB` storage without data loss:

```bash
npm run db:optimize:mysql
```

> **Oracle HeatWave MySQL Networking Tip:** OCI HeatWave DB Systems use private VCN endpoints by default (port `3306`). Deploy the Aeterna Vault Express server on an OCI Compute instance, OKE pod, or Container Instance attached to the same VCN (or peered VCN) with an ingress security list rule permitting TCP `3306` from the app subnet.

---

## 5. Run & Verify Locally

```bash
# Run unit tests (cryptography, Shamir, escalation engine, API validation, DB adapters)
npm test

# Type-check with TypeScript
npm run lint

# Start full-stack dev server on http://localhost:3000
npm run dev
```

Open `http://localhost:3000`:
- Click **Continue with Google** to sign in and sync your encrypted vault across devices.
- Or click **Open Sample Vault** (or visit `http://localhost:3000/?autostart=1`) to explore Elena Vance's pre-configured estate vault locally.

---

## 6. Production Deployment

```bash
# 1. Build frontend assets into dist/
npm run build

# 2. Start production Express server
NODE_ENV=production PORT=3000 npm start
```

Production checklist:
- Serve behind HTTPS/TLS (required by browsers for WebCrypto `crypto.subtle` APIs on non-localhost origins).
- Set all database secrets (`SQL_*` or `MYSQL_*`) via your cloud secret manager (never commit `.env`).
- Ensure `NODE_ENV=production` so Express serves the compiled `dist/` assets instead of Vite dev middleware.
- Verify `firebase-applet-config.json` contains your production Firebase project ID and your production domain is added to Firebase Auth **Authorized domains**.

---

## 7. Pushing to GitHub

1. Initialize Git (if not already initialized) and verify `.env` is ignored:
   ```bash
   git init
   git status
   ```
   Confirm `.env` does **not** appear in untracked files (`.gitignore` excludes `.env*` while keeping `.env.example`).

2. Create a commit and push to your GitHub repository:
   ```bash
   git add .
   git commit -m "feat: Aeterna Vault with dual PostgreSQL/MySQL support and documentation"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```

*(If running inside Google AI Studio, you can also use AI Studio's **Save / Export to GitHub** integration directly from the workspace toolbar.)*
