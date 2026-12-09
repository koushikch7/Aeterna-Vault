-- ============================================================================
-- AETERNA VAULT — Production Relational Database Schema (PostgreSQL / Cloud SQL)
-- Zero-Knowledge Invariant: Only opaque ciphertexts, IVs, auth tags, wrapped
-- DEKs, public keys, and RSA-OAEP encrypted Shamir shares are persisted.
-- Plaintext vault secrets, notes, confessions, and files NEVER touch this DB.
-- ============================================================================

CREATE TABLE IF NOT EXISTS users (
  id                          TEXT PRIMARY KEY,
  full_name                   TEXT NOT NULL,
  email                       TEXT NOT NULL UNIQUE,
  phone                       TEXT NOT NULL,
  password_auth_hash          TEXT NOT NULL,
  master_salt_b64             TEXT NOT NULL,
  pbkdf2_iterations           INTEGER NOT NULL DEFAULT 600000 CHECK (pbkdf2_iterations >= 600000),
  encrypted_master_vault_key  TEXT NOT NULL,
  master_key_iv_b64           TEXT NOT NULL,
  public_key_b64              TEXT NOT NULL,
  last_check_in_at            BIGINT NOT NULL,
  status                      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ESCALATING', 'TRIGGERED')),
  created_at                  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_items (
  id                          TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type                        TEXT NOT NULL CHECK (type IN ('SECRET', 'NOTE', 'DOCUMENT', 'CONFESSION')),
  encrypted_title_b64         TEXT NOT NULL,
  title_iv_b64                TEXT NOT NULL,
  title_auth_tag_b64          TEXT NOT NULL,
  encrypted_payload_b64       TEXT NOT NULL,
  payload_iv_b64              TEXT NOT NULL,
  payload_auth_tag_b64        TEXT NOT NULL,
  wrapped_dek_b64             TEXT NOT NULL,
  wrapped_dek_iv_b64          TEXT NOT NULL,
  file_blob_object_key        TEXT,
  file_name                   TEXT,
  file_mime_type              TEXT,
  file_size_bytes             BIGINT,
  file_iv_b64                 TEXT,
  file_auth_tag_b64           TEXT,
  file_sha256_hex             TEXT,
  destroyed_after_read        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                  BIGINT NOT NULL,
  updated_at                  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vault_items_user_id ON vault_items(user_id);

CREATE TABLE IF NOT EXISTS nominees (
  id                          TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                        TEXT NOT NULL,
  email                       TEXT NOT NULL,
  phone                       TEXT NOT NULL,
  relationship                TEXT NOT NULL,
  role_tag                    TEXT NOT NULL,
  public_key_b64              TEXT,
  public_key_fingerprint      TEXT,
  encrypted_private_key_backup TEXT,
  private_key_backup_iv_b64   TEXT,
  private_key_backup_salt_b64 TEXT,
  status                      TEXT NOT NULL DEFAULT 'PENDING_KEY' CHECK (status IN ('PENDING_KEY', 'VERIFIED', 'UNREACHABLE')),
  last_verified_at            BIGINT,
  invited_at                  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nominees_user_id ON nominees(user_id);

CREATE TABLE IF NOT EXISTS release_policies (
  id                          TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                        TEXT NOT NULL,
  description                 TEXT NOT NULL DEFAULT '',
  inactivity_days             INTEGER NOT NULL CHECK (inactivity_days >= 1),
  alert_interval_days         INTEGER NOT NULL CHECK (alert_interval_days >= 1),
  veto_window_days            INTEGER NOT NULL DEFAULT 7 CHECK (veto_window_days >= 1),
  quorum_type                 TEXT NOT NULL CHECK (quorum_type IN ('ALL', 'PERCENTAGE', 'CUSTOM_COUNT')),
  quorum_percent              INTEGER NOT NULL DEFAULT 75 CHECK (quorum_percent BETWEEN 1 AND 100),
  custom_threshold_count      INTEGER NOT NULL DEFAULT 2 CHECK (custom_threshold_count >= 1),
  require_proof_doc           BOOLEAN NOT NULL DEFAULT TRUE,
  state                       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    state IN (
      'ACTIVE',
      'ALERT_1_SENT',
      'ALERT_2_SENT',
      'ALERT_3_SENT',
      'NOMINEE_TRIGGERED',
      'CLAIM_UNDER_REVIEW',
      'VETO_COOLING_WINDOW',
      'RELEASED',
      'FROZEN_VETOED'
    )
  ),
  state_changed_at            BIGINT NOT NULL,
  alerts_sent_count           INTEGER NOT NULL DEFAULT 0,
  created_at                  BIGINT NOT NULL,
  updated_at                  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS policy_nominees (
  policy_id                   TEXT NOT NULL REFERENCES release_policies(id) ON DELETE CASCADE,
  nominee_id                  TEXT NOT NULL REFERENCES nominees(id) ON DELETE CASCADE,
  PRIMARY KEY (policy_id, nominee_id)
);

CREATE TABLE IF NOT EXISTS policy_item_rules (
  id                          TEXT PRIMARY KEY,
  policy_id                   TEXT NOT NULL REFERENCES release_policies(id) ON DELETE CASCADE,
  vault_item_id               TEXT NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE,
  recipient_mode              TEXT NOT NULL CHECK (
    recipient_mode IN ('SPECIFIC_NOMINEES', 'ALL_NOMINEES', 'EXTERNAL_RECIPIENTS', 'PUBLIC_ONE_TIME_LINK')
  ),
  target_nominee_ids_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  external_emails_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  public_reveal_slug          TEXT UNIQUE,
  burn_after_read             BOOLEAN NOT NULL DEFAULT FALSE,
  burned_at                   BIGINT
);

CREATE TABLE IF NOT EXISTS nominee_key_shares (
  id                          TEXT PRIMARY KEY,
  policy_id                   TEXT NOT NULL REFERENCES release_policies(id) ON DELETE CASCADE,
  vault_item_id               TEXT NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE,
  nominee_id                  TEXT NOT NULL REFERENCES nominees(id) ON DELETE CASCADE,
  share_index                 INTEGER NOT NULL,
  total_shares                INTEGER NOT NULL,
  threshold_k                 INTEGER NOT NULL,
  encrypted_share_hex         TEXT NOT NULL,
  created_at                  BIGINT NOT NULL,
  UNIQUE (policy_id, vault_item_id, nominee_id)
);

CREATE TABLE IF NOT EXISTS claim_submissions (
  id                          TEXT PRIMARY KEY,
  policy_id                   TEXT NOT NULL REFERENCES release_policies(id) ON DELETE CASCADE,
  initiated_by_nominee_id     TEXT NOT NULL REFERENCES nominees(id),
  proof_file_name             TEXT NOT NULL,
  proof_mime_type             TEXT NOT NULL,
  proof_doc_hash              TEXT NOT NULL,
  proof_category              TEXT NOT NULL CHECK (
    proof_category IN ('DEATH_CERTIFICATE', 'INCAPACITATION_CERTIFICATE', 'LEGAL_ABSENCE_ORDER')
  ),
  ocr_extracted_meta_json     JSONB NOT NULL,
  legal_attestation_signed    BOOLEAN NOT NULL DEFAULT TRUE,
  legal_attestation_statement TEXT NOT NULL,
  status                      TEXT NOT NULL CHECK (
    status IN ('PENDING_QUORUM', 'VETO_COOLING', 'RELEASED', 'VETOED_REVOKED', 'REJECTED')
  ),
  veto_ends_at                BIGINT,
  created_at                  BIGINT NOT NULL,
  updated_at                  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS nominee_votes (
  id                          TEXT PRIMARY KEY,
  claim_id                    TEXT NOT NULL REFERENCES claim_submissions(id) ON DELETE CASCADE,
  policy_id                   TEXT NOT NULL REFERENCES release_policies(id) ON DELETE CASCADE,
  nominee_id                  TEXT NOT NULL REFERENCES nominees(id),
  decision                    TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
  submitted_shares_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
  comment                     TEXT NOT NULL DEFAULT '',
  voted_at                    BIGINT NOT NULL,
  UNIQUE (claim_id, nominee_id)
);

-- Append-only immutable audit ledger (application DB role granted INSERT & SELECT only)
CREATE TABLE IF NOT EXISTS audit_logs (
  id                          TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor                       TEXT NOT NULL,
  actor_role                  TEXT NOT NULL CHECK (actor_role IN ('OWNER', 'NOMINEE', 'SYSTEM', 'PUBLIC_VIEWER')),
  action                      TEXT NOT NULL,
  details                     TEXT NOT NULL,
  timestamp                   BIGINT NOT NULL,
  integrity_hash              TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_ts ON audit_logs(user_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id                          TEXT PRIMARY KEY,
  policy_id                   TEXT REFERENCES release_policies(id) ON DELETE SET NULL,
  recipient_name              TEXT NOT NULL,
  recipient_address           TEXT NOT NULL,
  channels_json               JSONB NOT NULL,
  severity                    TEXT NOT NULL,
  alert_step                  INTEGER,
  subject                     TEXT NOT NULL,
  body                        TEXT NOT NULL,
  sent_at                     BIGINT NOT NULL
);
