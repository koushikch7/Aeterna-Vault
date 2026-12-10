#!/usr/bin/env node
/**
 * Aeterna Vault — Idempotent MySQL 8.0+ / Oracle HeatWave 100K+ Scale Migration Script
 *
 * Safely upgrades an existing `aeterna_vault` MySQL database in-place without dropping data:
 *   1. Adds `users.sync_version` (optimistic concurrency control)
 *   2. Adds `encrypted_blobs.ciphertext_bin` (`LONGBLOB`, 25% smaller than Base64) and makes `ciphertext_b64` nullable
 *   3. Ensures `ROW_FORMAT=DYNAMIC` across all 11 InnoDB tables
 *   4. Creates all missing high-selectivity composite indexes (for 100,000+ multi-tenant users)
 *   5. Runs `ANALYZE TABLE` across all 11 tables to refresh InnoDB optimizer statistics
 *
 * Usage:
 *   node scripts/migrate-mysql-scale.mjs
 */

import 'dotenv/config';
import fs from 'node:fs';

const EXPECTED_TABLES = [
  'users',
  'vault_items',
  'encrypted_blobs',
  'nominees',
  'release_policies',
  'policy_item_rules',
  'nominee_key_shares',
  'claims',
  'nominee_votes',
  'audit_logs',
  'notifications',
];

const COMPOSITE_INDEXES = [
  { table: 'users', name: 'idx_users_email', cols: '(email)' },
  { table: 'users', name: 'idx_users_inactivity_sweep', cols: '(vault_initialized, status, last_check_in_at)' },
  { table: 'vault_items', name: 'idx_vault_items_owner_created', cols: '(owner_uid, created_at DESC)' },
  { table: 'vault_items', name: 'idx_vault_items_owner_type_created', cols: '(owner_uid, type, created_at DESC)' },
  { table: 'vault_items', name: 'idx_vault_items_owner_updated', cols: '(owner_uid, updated_at DESC)' },
  { table: 'encrypted_blobs', name: 'idx_encrypted_blobs_owner_created', cols: '(owner_uid, created_at DESC)' },
  { table: 'nominees', name: 'idx_nominees_owner_status', cols: '(owner_uid, status)' },
  { table: 'nominees', name: 'idx_nominees_owner_email', cols: '(owner_uid, email)' },
  { table: 'nominees', name: 'idx_nominees_email', cols: '(email)' },
  { table: 'release_policies', name: 'idx_policies_owner_state', cols: '(owner_uid, state, state_changed_at)' },
  { table: 'release_policies', name: 'idx_policies_state_sweep', cols: '(state, state_changed_at)' },
  { table: 'policy_item_rules', name: 'idx_policy_rules_policy', cols: '(owner_uid, policy_id)' },
  { table: 'policy_item_rules', name: 'idx_policy_rules_item', cols: '(owner_uid, vault_item_id)' },
  { table: 'policy_item_rules', name: 'idx_policy_rules_public_slug', cols: '(public_reveal_slug)' },
  { table: 'nominee_key_shares', name: 'idx_key_shares_policy', cols: '(owner_uid, policy_id)' },
  { table: 'nominee_key_shares', name: 'idx_key_shares_item', cols: '(owner_uid, vault_item_id)' },
  { table: 'nominee_key_shares', name: 'idx_key_shares_nominee', cols: '(owner_uid, nominee_id)' },
  { table: 'claims', name: 'idx_claims_owner_created', cols: '(owner_uid, created_at DESC)' },
  { table: 'claims', name: 'idx_claims_owner_policy_status', cols: '(owner_uid, policy_id, status)' },
  { table: 'claims', name: 'idx_claims_veto_sweep', cols: '(status, veto_ends_at)' },
  { table: 'nominee_votes', name: 'idx_votes_claim', cols: '(owner_uid, claim_id)' },
  { table: 'nominee_votes', name: 'idx_votes_policy_nominee', cols: '(owner_uid, policy_id, nominee_id)' },
  { table: 'audit_logs', name: 'idx_audit_owner_ts', cols: '(owner_uid, timestamp DESC)' },
  { table: 'audit_logs', name: 'idx_audit_owner_action_ts', cols: '(owner_uid, action, timestamp DESC)' },
  { table: 'notifications', name: 'idx_notifications_owner_sent', cols: '(owner_uid, sent_at DESC)' },
  { table: 'notifications', name: 'idx_notifications_owner_policy_sent', cols: '(owner_uid, policy_id, sent_at DESC)' },
];

function buildSslConfig() {
  const mode = (process.env.MYSQL_SSL_MODE || 'REQUIRED').toUpperCase();
  if (mode === 'DISABLED' || mode === 'OFF' || mode === 'FALSE') return undefined;
  const caPath = process.env.MYSQL_SSL_CA_PATH;
  if (caPath && fs.existsSync(caPath)) {
    return { ca: fs.readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
  }
  return { rejectUnauthorized: mode === 'VERIFY_CA' || mode === 'VERIFY_IDENTITY' };
}

async function columnExists(conn, dbName, tableName, columnName) {
  const [rows] = await conn.execute(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [dbName, tableName, columnName]
  );
  return rows.length > 0;
}

async function indexExists(conn, dbName, tableName, indexName) {
  const [rows] = await conn.execute(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [dbName, tableName, indexName]
  );
  return rows.length > 0;
}

async function main() {
  const mysql = await import('mysql2/promise');
  const dbName = process.env.MYSQL_DATABASE || 'aeterna_vault';

  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || '3306'),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: dbName,
    ssl: buildSslConfig(),
  });

  try {
    console.log(`Connected to MySQL database "${dbName}" for 100K+ scale optimization...`);

    // 1. Add users.sync_version if missing
    if (!(await columnExists(conn, dbName, 'users', 'sync_version'))) {
      await conn.query(
        `ALTER TABLE users ADD COLUMN sync_version BIGINT NOT NULL DEFAULT 1 AFTER vault_created_at`
      );
      console.log('  + Added column users.sync_version');
    }

    // 2. Add encrypted_blobs.ciphertext_bin (LONGBLOB) and make ciphertext_b64 nullable
    if (!(await columnExists(conn, dbName, 'encrypted_blobs', 'ciphertext_bin'))) {
      await conn.query(
        `ALTER TABLE encrypted_blobs
         ADD COLUMN ciphertext_bin LONGBLOB NULL AFTER blob_id,
         MODIFY COLUMN ciphertext_b64 LONGTEXT NULL`
      );
      console.log('  + Added column encrypted_blobs.ciphertext_bin (LONGBLOB) & made ciphertext_b64 nullable');
    }

    // 3. Ensure ROW_FORMAT=DYNAMIC on all 11 tables
    for (const table of EXPECTED_TABLES) {
      await conn.query(`ALTER TABLE \`${table}\` ROW_FORMAT=DYNAMIC`);
    }
    console.log(`  + Verified ROW_FORMAT=DYNAMIC on all ${EXPECTED_TABLES.length} InnoDB tables`);

    // 4. Create all missing high-selectivity composite indexes
    let createdCount = 0;
    for (const idx of COMPOSITE_INDEXES) {
      if (!(await indexExists(conn, dbName, idx.table, idx.name))) {
        await conn.query(`CREATE INDEX \`${idx.name}\` ON \`${idx.table}\` ${idx.cols}`);
        console.log(`  + Created index ${idx.table}.${idx.name} ${idx.cols}`);
        createdCount += 1;
      }
    }
    console.log(`  + Composite index audit complete (${createdCount} new indexes added; ${COMPOSITE_INDEXES.length} total verified)`);

    // 5. Refresh optimizer statistics across all 11 tables
    await conn.query(`ANALYZE TABLE ${EXPECTED_TABLES.map((t) => `\`${t}\``).join(', ')}`);
    console.log('  + Refreshed InnoDB optimizer statistics (ANALYZE TABLE)');
    console.log('\nMySQL 100K+ scale optimization completed successfully.');
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
