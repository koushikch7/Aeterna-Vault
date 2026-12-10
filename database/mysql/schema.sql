-- =============================================================================
-- Aeterna Vault — MySQL 8.0+ & Oracle HeatWave MySQL High-Scale Schema
-- Zero-Knowledge Digital Legacy & Conditional Secret Keeper
--
-- Designed for 100,000+ (1 Lakh+) active multi-tenant users:
--   - Engine: InnoDB | ROW_FORMAT=DYNAMIC (off-page LOB pointers keep B-tree
--     index pages compact in InnoDB Buffer Pool RAM)
--   - Charset: utf8mb4 | Collation: utf8mb4_unicode_ci
--   - Strict multi-tenant isolation via composite primary keys (owner_uid, id)
--   - Raw binary LONGBLOB storage (`ciphertext_bin`) eliminates 33% Base64 bloat
--   - Covering composite indexes for O(log N) tenant queries, cascade deletes,
--     and global Dead-Man's Switch / Escalation / Veto sweeps
--   - Optimistic concurrency version counter (`users.sync_version`)
-- =============================================================================

CREATE TABLE IF NOT EXISTS users (
  uid VARCHAR(128) NOT NULL,
  email VARCHAR(320) NOT NULL,
  full_name VARCHAR(255) NOT NULL DEFAULT '',
  phone VARCHAR(64) NOT NULL DEFAULT '',
  vault_initialized TINYINT(1) NOT NULL DEFAULT 0,
  vault_user_id VARCHAR(128) NULL,
  password_auth_hash TEXT NULL,
  master_salt_b64 VARCHAR(128) NULL,
  pbkdf2_iterations INT NOT NULL DEFAULT 600000,
  encrypted_master_vault_key TEXT NULL,
  master_key_iv_b64 VARCHAR(64) NULL,
  public_key_b64 LONGTEXT NULL,
  last_check_in_at BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  simulated_clock_offset_days INT NOT NULL DEFAULT 0,
  vault_created_at BIGINT NOT NULL DEFAULT 0,
  sync_version BIGINT NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (uid),
  INDEX idx_users_email (email),
  INDEX idx_users_inactivity_sweep (vault_initialized, status, last_check_in_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS vault_items (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  type VARCHAR(32) NOT NULL,
  encrypted_title_b64 LONGTEXT NOT NULL,
  title_iv_b64 VARCHAR(64) NOT NULL,
  title_auth_tag_b64 VARCHAR(64) NOT NULL,
  encrypted_payload_b64 LONGTEXT NOT NULL,
  payload_iv_b64 VARCHAR(64) NOT NULL,
  payload_auth_tag_b64 VARCHAR(64) NOT NULL,
  wrapped_dek_b64 TEXT NOT NULL,
  wrapped_dek_iv_b64 VARCHAR(64) NOT NULL,
  file_meta_json JSON NULL,
  destroyed_after_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_vault_items_owner_created (owner_uid, created_at DESC),
  INDEX idx_vault_items_owner_type_created (owner_uid, type, created_at DESC),
  INDEX idx_vault_items_owner_updated (owner_uid, updated_at DESC),
  CONSTRAINT fk_vault_items_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS encrypted_blobs (
  owner_uid VARCHAR(128) NOT NULL,
  blob_id VARCHAR(160) NOT NULL,
  ciphertext_bin LONGBLOB NULL,
  ciphertext_b64 LONGTEXT NULL,
  size_bytes INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_uid, blob_id),
  INDEX idx_encrypted_blobs_owner_created (owner_uid, created_at DESC),
  CONSTRAINT fk_encrypted_blobs_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS nominees (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(320) NOT NULL,
  phone VARCHAR(64) NOT NULL,
  relationship VARCHAR(128) NOT NULL,
  role_tag VARCHAR(128) NOT NULL,
  public_key_b64 LONGTEXT NULL,
  public_key_fingerprint VARCHAR(128) NULL,
  encrypted_private_key_backup LONGTEXT NULL,
  private_key_backup_iv_b64 VARCHAR(64) NULL,
  private_key_backup_salt_b64 VARCHAR(128) NULL,
  demo_passphrase_hint VARCHAR(255) NULL,
  status VARCHAR(32) NOT NULL,
  last_verified_at BIGINT NULL,
  invited_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_nominees_owner_status (owner_uid, status),
  INDEX idx_nominees_owner_email (owner_uid, email),
  INDEX idx_nominees_email (email),
  CONSTRAINT fk_nominees_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS release_policies (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  name VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  inactivity_days INT NOT NULL,
  alert_interval_days INT NOT NULL,
  veto_window_days INT NOT NULL,
  quorum_type VARCHAR(32) NOT NULL,
  quorum_percent INT NOT NULL,
  custom_threshold_count INT NOT NULL,
  require_proof_doc TINYINT(1) NOT NULL DEFAULT 1,
  assigned_nominee_ids_json JSON NOT NULL,
  state VARCHAR(48) NOT NULL,
  state_changed_at BIGINT NOT NULL,
  alerts_sent_count INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_policies_owner_state (owner_uid, state, state_changed_at),
  INDEX idx_policies_state_sweep (state, state_changed_at),
  CONSTRAINT fk_release_policies_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS policy_item_rules (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  policy_id VARCHAR(128) NOT NULL,
  vault_item_id VARCHAR(128) NOT NULL,
  recipient_mode VARCHAR(48) NOT NULL,
  target_nominee_ids_json JSON NOT NULL,
  external_emails_json JSON NOT NULL,
  public_reveal_slug VARCHAR(160) NULL,
  burn_after_read TINYINT(1) NOT NULL DEFAULT 0,
  burned_at BIGINT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_policy_rules_policy (owner_uid, policy_id),
  INDEX idx_policy_rules_item (owner_uid, vault_item_id),
  INDEX idx_policy_rules_public_slug (public_reveal_slug),
  CONSTRAINT fk_policy_item_rules_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS nominee_key_shares (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(255) NOT NULL,
  policy_id VARCHAR(128) NOT NULL,
  vault_item_id VARCHAR(128) NOT NULL,
  nominee_id VARCHAR(128) NOT NULL,
  share_index INT NOT NULL,
  total_shares INT NOT NULL,
  threshold_k INT NOT NULL,
  encrypted_share_hex LONGTEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_key_shares_policy (owner_uid, policy_id),
  INDEX idx_key_shares_item (owner_uid, vault_item_id),
  INDEX idx_key_shares_nominee (owner_uid, nominee_id),
  CONSTRAINT fk_nominee_key_shares_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS claims (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  policy_id VARCHAR(128) NOT NULL,
  initiated_by_nominee_id VARCHAR(128) NOT NULL,
  proof_file_name VARCHAR(255) NOT NULL,
  proof_mime_type VARCHAR(128) NOT NULL,
  proof_doc_hash VARCHAR(128) NOT NULL,
  proof_category VARCHAR(64) NOT NULL,
  ocr_extracted_meta_json JSON NOT NULL,
  legal_attestation_signed TINYINT(1) NOT NULL DEFAULT 1,
  legal_attestation_statement TEXT NOT NULL,
  status VARCHAR(32) NOT NULL,
  veto_ends_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_claims_owner_created (owner_uid, created_at DESC),
  INDEX idx_claims_owner_policy_status (owner_uid, policy_id, status),
  INDEX idx_claims_veto_sweep (status, veto_ends_at),
  CONSTRAINT fk_claims_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS nominee_votes (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  claim_id VARCHAR(128) NOT NULL,
  policy_id VARCHAR(128) NOT NULL,
  nominee_id VARCHAR(128) NOT NULL,
  decision VARCHAR(32) NOT NULL,
  submitted_shares_json JSON NOT NULL,
  comment TEXT NOT NULL,
  voted_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_votes_claim (owner_uid, claim_id),
  INDEX idx_votes_policy_nominee (owner_uid, policy_id, nominee_id),
  CONSTRAINT fk_nominee_votes_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS audit_logs (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  actor VARCHAR(255) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  action VARCHAR(128) NOT NULL,
  details TEXT NOT NULL,
  timestamp BIGINT NOT NULL,
  integrity_hash VARCHAR(128) NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_audit_owner_ts (owner_uid, timestamp DESC),
  INDEX idx_audit_owner_action_ts (owner_uid, action, timestamp DESC),
  CONSTRAINT fk_audit_logs_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;

CREATE TABLE IF NOT EXISTS notifications (
  owner_uid VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  policy_id VARCHAR(128) NULL,
  recipient_name VARCHAR(255) NOT NULL,
  recipient_address VARCHAR(320) NOT NULL,
  channels_json JSON NOT NULL,
  severity VARCHAR(32) NOT NULL,
  alert_step INT NULL,
  subject VARCHAR(512) NOT NULL,
  body TEXT NOT NULL,
  sent_at BIGINT NOT NULL,
  PRIMARY KEY (owner_uid, id),
  INDEX idx_notifications_owner_sent (owner_uid, sent_at DESC),
  INDEX idx_notifications_owner_policy_sent (owner_uid, policy_id, sent_at DESC),
  CONSTRAINT fk_notifications_owner
    FOREIGN KEY (owner_uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC;
