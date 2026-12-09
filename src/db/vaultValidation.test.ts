import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateBlobId,
  validateEncryptedVaultItem,
  validateNomineeInput,
  validatePolicyInput,
  validateVaultStatePayload,
} from './vaultValidation.ts';

const validEncryptedItem = {
  id: 'itm_1',
  userId: 'usr_1',
  type: 'SECRET',
  encryptedTitleB64: 'YWJj',
  titleIvB64: 'MTIzNDU2Nzg5MDEy',
  titleAuthTagB64: 'dGFnMTIz',
  encryptedPayloadB64: 'ZGVm',
  payloadIvB64: 'MTIzNDU2Nzg5MDEy',
  payloadAuthTagB64: 'dGFnNDU2',
  wrappedDekB64: 'd3JhcHBlZA==',
  wrappedDekIvB64: 'aXYxMjM0NTY3ODkw',
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

test('validateEncryptedVaultItem accepts properly encrypted AES-GCM record', () => {
  const res = validateEncryptedVaultItem(validEncryptedItem);
  assert.equal(res.valid, true);
});

test('validateEncryptedVaultItem rejects plaintext leakage fields', () => {
  const res = validateEncryptedVaultItem({
    ...validEncryptedItem,
    plaintextPayload: 'top-secret-password',
  });
  assert.equal(res.valid, false);
  assert.match(res.error ?? '', /Zero-knowledge violation/);
});

test('validateEncryptedVaultItem rejects missing wrappedDekB64', () => {
  const res = validateEncryptedVaultItem({
    ...validEncryptedItem,
    wrappedDekB64: '',
  });
  assert.equal(res.valid, false);
});

test('validateNomineeInput validates email and status', () => {
  assert.equal(
    validateNomineeInput({ id: 'nom_1', name: 'Marcus', email: 'm@example.com', status: 'VERIFIED' }).valid,
    true
  );
  assert.equal(
    validateNomineeInput({ id: 'nom_1', name: 'Marcus', email: 'not-an-email', status: 'VERIFIED' }).valid,
    false
  );
});

test('validatePolicyInput enforces inactivity bounds and quorum type', () => {
  assert.equal(
    validatePolicyInput({ id: 'pol_1', name: 'Estate', inactivityDays: 30, quorumType: 'PERCENTAGE' }).valid,
    true
  );
  assert.equal(
    validatePolicyInput({ id: 'pol_1', name: 'Estate', inactivityDays: 0, quorumType: 'PERCENTAGE' }).valid,
    false
  );
});

test('validateVaultStatePayload checks nested arrays', () => {
  const ok = validateVaultStatePayload({
    vaultItems: [validEncryptedItem],
    nominees: [{ id: 'nom_1', name: 'Marcus', email: 'm@example.com', status: 'VERIFIED' }],
    policies: [{ id: 'pol_1', name: 'Estate', inactivityDays: 30, quorumType: 'ALL' }],
  });
  assert.equal(ok.valid, true);
});

test('validateBlobId rejects path traversal characters', () => {
  assert.equal(validateBlobId('blob_itm_123_1700000000'), true);
  assert.equal(validateBlobId('../etc/passwd'), false);
  assert.equal(validateBlobId(''), false);
});
