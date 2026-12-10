import test from 'node:test';
import assert from 'node:assert/strict';
import { appendAuditEntry } from '../store/repository.ts';
import {
  generateFamilyCustodyBriefing,
  verifyAuditChain,
} from './auditVerifier.ts';
import type { AuditLogEntry } from '../types/vault.ts';

test('verifyAuditChain verifies an intact multi-entry SHA-256 hash chain', async () => {
  let logs: AuditLogEntry[] = [];
  logs = await appendAuditEntry(logs, 'usr_1', 'Elena Vance', 'OWNER', 'VAULT_INITIALIZED', 'Vault created.', 1700000001000);
  logs = await appendAuditEntry(logs, 'usr_1', 'Elena Vance', 'OWNER', 'VAULT_ITEM_CREATED', 'Added deed.', 1700000002000);
  logs = await appendAuditEntry(logs, 'usr_1', 'System', 'SYSTEM', 'OWNER_CHECK_IN', 'Check-in recorded.', 1700000003000);

  const result = await verifyAuditChain(logs);
  assert.equal(result.valid, true);
  assert.equal(result.totalChecked, 3);
  assert.equal(result.verifiedCount, 3);
  assert.equal(result.brokenEntryId, null);
  assert.equal(result.headHash, logs[0].integrityHash);
});

test('verifyAuditChain detects single-character tampering anywhere in historical ledger', async () => {
  let logs: AuditLogEntry[] = [];
  logs = await appendAuditEntry(logs, 'usr_1', 'Elena Vance', 'OWNER', 'VAULT_INITIALIZED', 'Vault created.', 1700000001000);
  logs = await appendAuditEntry(logs, 'usr_1', 'Elena Vance', 'OWNER', 'POLICY_CREATED', 'Quorum set to 75%.', 1700000002000);
  logs = await appendAuditEntry(logs, 'usr_1', 'Elena Vance', 'OWNER', 'OWNER_CHECK_IN', 'Verified alive.', 1700000003000);

  // Tamper with middle entry details (newest-first index 1)
  const tampered = logs.map((entry, idx) =>
    idx === 1 ? { ...entry, details: 'Quorum set to 10%.' } : entry
  );

  const result = await verifyAuditChain(tampered);
  assert.equal(result.valid, false);
  assert.equal(result.brokenEntryId, tampered[1].id);
  assert.equal(result.brokenChronologicalIndex, 1);
});

test('generateFamilyCustodyBriefing includes policy rules and fingerprints without any secrets', () => {
  const briefing = generateFamilyCustodyBriefing({
    user: {
      id: 'usr_1',
      fullName: 'Elena Vance',
      email: 'elena@example.com',
      phone: '+1-555-0100',
      passwordAuthHash: 'SHOULD_NOT_APPEAR',
      masterSaltB64: 'SHOULD_NOT_APPEAR_SALT',
      pbkdf2Iterations: 600000,
      encryptedMasterVaultKey: 'SHOULD_NOT_APPEAR_MVK',
      masterKeyIvB64: 'iv',
      publicKeyB64: 'pub',
      lastCheckInAt: 1700000000000,
      status: 'ACTIVE',
      createdAt: 1700000000000,
    },
    nominees: [
      {
        id: 'nom_1',
        userId: 'usr_1',
        name: 'Marcus Vance',
        email: 'marcus@example.com',
        phone: '+1-555-0101',
        relationship: 'Spouse',
        roleTag: 'Co-Executor',
        publicKeyFingerprint: 'AA:BB:CC:DD:EE:FF',
        status: 'VERIFIED',
        lastVerifiedAt: 1700000000000,
        invitedAt: 1700000000000,
      },
    ],
    policies: [
      {
        id: 'pol_1',
        userId: 'usr_1',
        name: 'Estate Legacy Policy',
        description: 'Primary estate release',
        inactivityDays: 30,
        alertIntervalDays: 7,
        quorumType: 'PERCENTAGE',
        quorumPercent: 75,
        customThresholdCount: 3,
        vetoWindowDays: 7,
        requireProofDoc: true,
        assignedNomineeIds: ['nom_1'],
        state: 'ACTIVE',
        stateChangedAt: 1700000000000,
        alertsSentCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      },
    ],
    vaultItemsCount: 6,
    ledgerHeadHash: 'abcdef1234567890',
    generatedAtMs: 1765353600000,
  });

  assert.match(briefing, /ZERO-SECRET FAMILY EMERGENCY CUSTODY BRIEFING/);
  assert.match(briefing, /Marcus Vance/);
  assert.match(briefing, /AA:BB:CC:DD:EE:FF/);
  assert.match(briefing, /75% nominee quorum/);
  assert.doesNotMatch(briefing, /SHOULD_NOT_APPEAR/);
});
