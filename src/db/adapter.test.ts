import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getVaultDataStore, resolveDatabaseDialect } from './adapter.ts';

test('resolveDatabaseDialect defaults to postgresql when unset or postgres', () => {
  assert.equal(resolveDatabaseDialect({}), 'postgresql');
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'postgresql' }), 'postgresql');
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'postgres' }), 'postgresql');
});

test('resolveDatabaseDialect selects mysql for mysql, heatwave, and oracle-heatwave', () => {
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'mysql' }), 'mysql');
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'MYSQL' }), 'mysql');
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'heatwave' }), 'mysql');
  assert.equal(resolveDatabaseDialect({ DB_DIALECT: 'oracle-heatwave' }), 'mysql');
});

test('getVaultDataStore returns complete VaultDataStore contract for both dialects', () => {
  const requiredMethods = [
    'getOrCreateUser',
    'loadUserVaultState',
    'syncUserVaultState',
    'recordQuickCheckIn',
    'clearUserVault',
    'putEncryptedBlob',
    'getEncryptedBlob',
    'deleteEncryptedBlobRecord',
    'listVaultItems',
    'upsertVaultItem',
    'deleteVaultItem',
    'listNominees',
    'upsertNominee',
    'deleteNominee',
    'listPolicies',
    'upsertPolicy',
    'deletePolicy',
    'listAuditLogs',
    'closePool',
  ] as const;

  for (const dialect of ['postgresql', 'mysql'] as const) {
    const store = getVaultDataStore({ DB_DIALECT: dialect });
    for (const method of requiredMethods) {
      assert.equal(typeof store[method], 'function', `${dialect} store missing ${method}`);
    }
  }
});

test('MySQL DDL schema defines all 11 multi-tenant tables with InnoDB, ROW_FORMAT=DYNAMIC, binary blobs, and 100K+ composite indexes', () => {
  const schemaPath = path.resolve(process.cwd(), 'database/mysql/schema.sql');
  const ddl = fs.readFileSync(schemaPath, 'utf8');
  const expectedTables = [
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
  for (const table of expectedTables) {
    assert.match(ddl, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), `Missing table ${table}`);
  }
  assert.match(ddl, /ENGINE=InnoDB/);
  assert.match(ddl, /utf8mb4_unicode_ci/);
  assert.match(ddl, /ROW_FORMAT=DYNAMIC/);
  assert.match(ddl, /sync_version BIGINT NOT NULL DEFAULT 1/);
  assert.match(ddl, /ciphertext_bin LONGBLOB NULL/);

  const expectedHighScaleIndexes = [
    'idx_users_inactivity_sweep',
    'idx_vault_items_owner_type_created',
    'idx_vault_items_owner_updated',
    'idx_encrypted_blobs_owner_created',
    'idx_nominees_owner_status',
    'idx_nominees_email',
    'idx_policies_owner_state',
    'idx_policies_state_sweep',
    'idx_policy_rules_item',
    'idx_policy_rules_public_slug',
    'idx_key_shares_item',
    'idx_key_shares_nominee',
    'idx_claims_owner_policy_status',
    'idx_claims_veto_sweep',
    'idx_votes_policy_nominee',
    'idx_audit_owner_action_ts',
    'idx_notifications_owner_policy_sent',
  ];
  for (const idx of expectedHighScaleIndexes) {
    assert.match(ddl, new RegExp(`INDEX ${idx}\\b`), `Missing high-scale composite index ${idx}`);
  }
});
