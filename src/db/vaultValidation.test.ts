import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VAULT_STATE_LIMITS,
  validateBase64Payload,
  validateBlobId,
  validateEncryptedVaultItem,
  validateEntityId,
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

test('validateNomineeInput validates email, status, and rejects privateKey leakage', () => {
  assert.equal(
    validateNomineeInput({ id: 'nom_1', name: 'Marcus', email: 'm@example.com', status: 'VERIFIED' }).valid,
    true
  );
  assert.equal(
    validateNomineeInput({ id: 'nom_1', name: 'Marcus', email: 'not-an-email', status: 'VERIFIED' }).valid,
    false
  );
  const leaked = validateNomineeInput({
    id: 'nom_1',
    name: 'Marcus',
    email: 'm@example.com',
    status: 'VERIFIED',
    privateKey: 'raw-pkcs8-secret',
  });
  assert.equal(leaked.valid, false);
  assert.match(leaked.error ?? '', /Zero-knowledge violation/);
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

test('validateVaultStatePayload checks nested arrays, user secret keys, and array size ceilings', () => {
  const ok = validateVaultStatePayload({
    vaultItems: [validEncryptedItem],
    nominees: [{ id: 'nom_1', name: 'Marcus', email: 'm@example.com', status: 'VERIFIED' }],
    policies: [{ id: 'pol_1', name: 'Estate', inactivityDays: 30, quorumType: 'ALL' }],
  });
  assert.equal(ok.valid, true);

  const userSecretLeak = validateVaultStatePayload({
    user: { masterPassphrase: 'should-never-reach-server' },
    vaultItems: [],
    nominees: [],
    policies: [],
  });
  assert.equal(userSecretLeak.valid, false);
  assert.match(userSecretLeak.error ?? '', /Zero-knowledge violation/);

  const oversized = validateVaultStatePayload({
    vaultItems: [],
    nominees: [],
    policies: [],
    notifications: new Array(VAULT_STATE_LIMITS.notifications + 1).fill({ id: 'n' }),
  });
  assert.equal(oversized.valid, false);
  assert.match(oversized.error ?? '', /exceeds maximum allowed size/);
});

test('validateBlobId and validateEntityId reject traversal and injection characters', () => {
  assert.equal(validateBlobId('blob_itm_123_1700000000'), true);
  assert.equal(validateBlobId('../etc/passwd'), false);
  assert.equal(validateBlobId(''), false);

  assert.equal(validateEntityId('itm_abc-123:456'), true);
  assert.equal(validateEntityId('../drop-table'), false);
  assert.equal(validateEntityId('id with spaces'), false);
  assert.equal(validateEntityId('a'.repeat(129)), false);
});

test('validateBase64Payload validates strict Base64 syntax in linear time', () => {
  assert.equal(validateBase64Payload('YWJjZA=='), true);
  assert.equal(validateBase64Payload('d3JhcHBlZA=='), true);
  assert.equal(validateBase64Payload('not-valid-base64!@#'), false);
  assert.equal(validateBase64Payload('YWJj='), false);
  assert.equal(validateBase64Payload('==YWJj'), false);
  assert.equal(validateBase64Payload(''), false);
});
