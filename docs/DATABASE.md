# Database Architecture, 100K+ Scale Design & Dual-Dialect Reference

Aeterna Vault persists all encrypted vault metadata, ciphertexts, binary document blobs, Shamir key shares, release policies, claims, votes, notifications, and audit logs in a relational SQL database engineered for **100,000+ (1 Lakh+) active multi-tenant users** without performance degradation. The backend supports **PostgreSQL** and **MySQL 8.0+ / Oracle HeatWave MySQL** behind a unified `VaultDataStore` interface.

---

## 1. Dual-Dialect Adapter Design

The runtime dialect is selected in `src/db/adapter.ts` via the `DB_DIALECT` environment variable:

| `DB_DIALECT` Value | Engine | Implementation | Schema Source |
| :--- | :--- | :--- | :--- |
| `postgresql` *(default)* | PostgreSQL 15+ / Google Cloud SQL | `src/db/vaultStore.ts` (Drizzle ORM + `pg.Pool`) | `src/db/schema.ts` |
| `mysql`, `heatwave`, `oracle-heatwave` | MySQL 8.0+ / Oracle HeatWave MySQL | `src/db/mysqlStore.ts` (Parameterized SQL + TLS pool) | `database/mysql/schema.sql` |

Both implementations enforce identical enterprise guarantees:
- **Strict Multi-Tenant Isolation:** Every table is keyed by `owner_uid` (the authenticated user's verified Firebase Auth UID).
- **Composite Primary Keys:** All child tables use `(owner_uid, id)` (or `(owner_uid, blob_id)`) so InnoDB clustered indexes co-locate all rows for a single tenant on contiguous B-tree leaf pages—guaranteeing O(log N) tenant reads even across 100,000+ accounts and tens of millions of rows.
- **ACID Transactions:** State syncs, atomic check-ins, and cascade deletions execute inside atomic SQL transactions.
- **Zero-Knowledge Enforcement:** Server routes validate all payloads through `src/db/vaultValidation.ts` before invoking the data store, rejecting any unencrypted plaintext fields.
- **Sanitized Error Handling:** Raw database driver exceptions are logged server-side and translated into generic HTTP errors so internal table schemas and hostnames are never exposed to clients.

---

## 2. 100,000+ (1 Lakh+) User Performance Architecture

At 100,000 users (~1–3M encrypted items, ~6M Shamir key shares, ~5–50M audit logs, and hundreds of GBs of encrypted PDFs), naive ORM patterns fail due to write amplification, missing composite indexes, Base64 bloat, and unbounded queries. Aeterna Vault eliminates every one of these bottlenecks:

### 2.1 Differential Chunked Batch Sync (Zero Delete-All Churn)
- **Chunked Multi-Row Parameterized Upserts (`src/db/scaleUtils.ts`):** `syncUserVaultState()` groups rows into 200-row batches (`INSERT INTO ... VALUES (...), (...) ON DUPLICATE KEY UPDATE` in MySQL; `onConflictDoUpdate` in PostgreSQL), collapsing hundreds of sequential round-trips into **1 query per table** (~15x–50x faster over WAN links).
- **Targeted Orphan Pruning:** Mutable tables (`vault_items`, `nominees`, `release_policies`, `policy_item_rules`, `nominee_key_shares`, `claims`, `nominee_votes`) prune ONLY removed IDs (`DELETE ... WHERE owner_uid = ? AND id NOT IN (...)`), preventing InnoDB B-tree page splits, redo/undo log churn, and PostgreSQL MVCC dead-tuple bloat.
- **Append-Only Immutable Ledgers:** `audit_logs` and `notifications` use `INSERT IGNORE` (MySQL) / `ON CONFLICT DO NOTHING` (PostgreSQL). Historical logs are never deleted or rewritten during syncs, preserving full history beyond the 500-row active UI window.

### 2.2 Compact Raw Binary Blob Storage (`LONGBLOB` / `BYTEA`)
- `encrypted_blobs` decodes Base64 ciphertext to raw binary (`ciphertext_bin` as `LONGBLOB` in MySQL / `BYTEA` in PostgreSQL) on write and encodes back to Base64 on read, with seamless read fallback for any legacy `ciphertext_b64` rows.
- Eliminates the **33% Base64 storage inflation** (reducing disk usage, InnoDB Buffer Pool pressure, and backup volumes by **25%**).
- Enforces a strict 25 MB per-file binary cap (`413 Payload Too Large` on violation).

### 2.3 InnoDB `ROW_FORMAT=DYNAMIC` & Off-Page LOB Storage
- Every MySQL / Oracle HeatWave table explicitly uses `ENGINE=InnoDB ROW_FORMAT=DYNAMIC`.
- Large encrypted fields (`LONGTEXT`, `LONGBLOB`, `JSON`) are stored off-page with compact 20-byte pointers inside the clustered B-tree, allowing hot primary and composite index pages for 100,000+ users to stay resident in InnoDB Buffer Pool RAM.

### 2.4 High-Selectivity Composite Index Strategy (26 Indexes)
Every hot tenant query, cascade delete, and global Dead-Man's Switch sweep is backed by a targeted composite index across both MySQL and PostgreSQL:

| Table | Composite Index | Purpose at 100K+ Scale |
| :--- | :--- | :--- |
| `users` | `idx_users_email (email)` | Fast account lookup by email |
| `users` | `idx_users_inactivity_sweep (vault_initialized, status, last_check_in_at)` | O(log N) global Dead-Man's Switch overdue user sweep |
| `vault_items` | `idx_vault_items_owner_created (owner_uid, created_at DESC)` | Paginated newest-first vault listing |
| `vault_items` | `idx_vault_items_owner_type_created (owner_uid, type, created_at DESC)` | Fast category tab filtering (`SECRET`, `NOTE`, `DOCUMENT`, `CONFESSION`) |
| `vault_items` | `idx_vault_items_owner_updated (owner_uid, updated_at DESC)` | Incremental delta sync queries |
| `encrypted_blobs` | `idx_encrypted_blobs_owner_created (owner_uid, created_at DESC)` | Per-tenant storage quota & orphan accounting |
| `nominees` | `idx_nominees_owner_status (owner_uid, status)` | Instant verified-quorum eligibility checks |
| `nominees` | `idx_nominees_owner_email (owner_uid, email)` & `idx_nominees_email (email)` | Fast tenant & cross-vault nominee portal lookup |
| `release_policies` | `idx_policies_owner_state (owner_uid, state, state_changed_at)` | Tenant policy dashboard & veto checks |
| `release_policies` | `idx_policies_state_sweep (state, state_changed_at)` | Global escalation worker sweep (`ALERTING`, `VETO_COOLING_WINDOW`) |
| `policy_item_rules` | `idx_policy_rules_policy (owner_uid, policy_id)` | Policy rule listing & cascade deletion |
| `policy_item_rules` | `idx_policy_rules_item (owner_uid, vault_item_id)` | O(log N) cascade cleanup on `deleteVaultItem` |
| `policy_item_rules` | `idx_policy_rules_public_slug (public_reveal_slug)` | O(1) one-time Burn-After-Read public reveal lookup |
| `nominee_key_shares` | `idx_key_shares_policy`, `idx_key_shares_item`, `idx_key_shares_nominee` | O(log N) Shamir key lookup & cascade cleanup across 6M+ shares |
| `claims` | `idx_claims_owner_created`, `idx_claims_owner_policy_status` | Fast tenant claim review |
| `claims` | `idx_claims_veto_sweep (status, veto_ends_at)` | Global veto cooling-window expiry sweep |
| `nominee_votes` | `idx_votes_claim (owner_uid, claim_id)` & `idx_votes_policy_nominee` | Fast quorum tallying |
| `audit_logs` | `idx_audit_owner_ts (owner_uid, timestamp DESC)` & `idx_audit_owner_action_ts` | Bounded newest-first audit pagination & action filtering |
| `notifications` | `idx_notifications_owner_sent` & `idx_notifications_owner_policy_sent` | Bounded alert history lookup |

### 2.5 Bounded Reads, Explicit Projections, Pagination & Fast Check-In
- **Explicit Column Projections:** Every MySQL `SELECT` enumerates explicit columns (zero `SELECT *`).
- **Bounded Initial Load:** `loadUserVaultState()` caps `audit_logs` and `notifications` to the latest `500` records (`STATE_LOG_WINDOW_LIMIT`), keeping login latency constant regardless of account age.
- **Paginated REST Endpoints:** `GET /api/vault/items`, `/api/vault/nominees`, `/api/vault/policies`, and `/api/vault/audit` support clamped `?limit=&offset=` pagination (`max: 500`).
- **Lightweight Atomic Check-In (`POST /api/vault/checkin`):** Updates `users.last_check_in_at`, bumps `users.sync_version` (optimistic concurrency tracking), and optionally appends 1 audit entry in a minimal 2-statement transaction.
- **Zero-Lock Foreign-Key Parent Guard:** Granular item/blob/nominee/policy writes use `INSERT IGNORE` (MySQL) / `ON CONFLICT DO NOTHING` (PostgreSQL) instead of a full `SELECT` + `UPDATE` round-trip on `users`.

### 2.6 Connection Pooling, Backpressure, Gzip & Graceful Shutdown
- **MySQL / Oracle HeatWave Pool (`src/db/mysqlStore.ts`):**
  - Env-tunable `MYSQL_POOL_LIMIT` (default `25`), bounded `MYSQL_QUEUE_LIMIT` (default `200` to prevent Node.js OOM under traffic bursts), `MYSQL_MAX_IDLE` (`10`), `MYSQL_IDLE_TIMEOUT_MS` (`60000`), TCP Keep-Alive (`enableKeepAlive: true`), UTC timezone (`'Z'`), and TLS (`MYSQL_SSL_MODE=REQUIRED`).
- **PostgreSQL Pool (`src/db/index.ts`):**
  - Env-tunable `PG_POOL_MAX` (default `25`), `PG_IDLE_TIMEOUT_MS` (`30000`), `PG_CONNECT_TIMEOUT_MS` (`15000`), and `PG_STATEMENT_TIMEOUT_MS` (`15000`) to kill runaway queries automatically.
- **API Layer (`server.ts` + `src/middleware/rateLimit.ts`):**
  - Built-in Gzip JSON compression for responses >= 1 KB (`Accept-Encoding: gzip`).
  - Sliding-window rate limiting (`API_RATE_LIMIT_PER_MIN`, default `180/min` per IP) protecting SQL connection pools during bursts.
  - Graceful `SIGTERM` / `SIGINT` hooks calling `store.closePool()` to drain in-flight transactions cleanly.

---

## 3. Relational Schema (11 Tables)

All 11 tables share the exact same logical schema across PostgreSQL and MySQL:

1. **`users`** — Root account, zero-knowledge KDF params (`master_salt_b64`, `pbkdf2_iterations`, `encrypted_master_vault_key`, `public_key_b64`), `last_check_in_at`, `status`, and `sync_version`.
2. **`vault_items`** — Opaque client-side `AES-256-GCM` encrypted records (`SECRET`, `NOTE`, `DOCUMENT`, `CONFESSION`).
3. **`encrypted_blobs`** — Raw binary (`LONGBLOB` / `BYTEA`) encrypted document payloads up to 25 MB.
4. **`nominees`** — Trusted custodians and their `RSA-OAEP` onboarding/verification status.
5. **`release_policies`** — Conditional inactivity switches, quorum rules, and escalation state machine.
6. **`policy_item_rules`** — Per-item routing directives (`SPECIFIC_NOMINEES`, `ALL_NOMINEES`, `EXTERNAL_RECIPIENTS`, `PUBLIC_ONE_TIME_LINK`) and Burn-After-Read status.
7. **`nominee_key_shares`** — `RSA-OAEP` wrapped Shamir's Secret Sharing (`GF(2^8)`) DEK shares.
8. **`claims`** — Nominee unavailability claims, proof document SHA-256 hashes, legal attestations, and `veto_ends_at`.
9. **`nominee_votes`** — Custodian approval/rejection votes and released shares during quorum voting.
10. **`audit_logs`** — Append-only SHA-256 hash-chained immutable audit ledger.
11. **`notifications`** — Multi-channel alert dispatch history (`EMAIL`, `SMS`, `WHATSAPP`, `IN_APP`).

---

## 4. Upgrading Existing Databases & Scaling Beyond 100K -> 1M+ Users

### Applying 100K+ Optimizations to an Existing MySQL / HeatWave Database
Run the idempotent in-place migration script (safe to run repeatedly with zero downtime/data loss):

```bash
npm run db:optimize:mysql
```

This script verifies `users.sync_version`, upgrades `encrypted_blobs` with `ciphertext_bin (LONGBLOB)`, enforces `ROW_FORMAT=DYNAMIC`, creates all 26 composite indexes, and runs `ANALYZE TABLE` across all 11 tables.

### Infrastructure Recommendations at 100,000+ to 1,000,000+ Users
1. **Oracle HeatWave MySQL / Cloud SQL Sizing:** Provision at least 16–32 GB RAM (`innodb_buffer_pool_size` ~70–80% of RAM) so all 26 B-tree indexes fit entirely in memory; enable High Availability (HA) across Availability Domains and automated point-in-time recovery (PITR) backups.
2. **External Object Storage Offload (Optional at >1 TB of PDFs):** Because `encrypted_blobs` is strictly isolated behind `putEncryptedBlob` / `getEncryptedBlob` / `deleteEncryptedBlobRecord`, deployments storing terabytes of encrypted documents can transparently swap the blob table for **OCI Object Storage** or **Google Cloud Storage** while retaining SQL metadata.
3. **Read Replicas & Connection Proxy:** At >500 concurrent active requests/sec, place **ProxySQL** (MySQL) or **PgBouncer** (PostgreSQL) in transaction-pooling mode between stateless Express API replicas and the database, and route read-only analytics/audit exports to a read replica.
4. **Time-Based Archival for `audit_logs` & `notifications`:** Beyond 50M audit rows, archive records older than 24 months to cold Parquet/Object Storage or enable yearly range partitioning on `(owner_uid, timestamp)`.
