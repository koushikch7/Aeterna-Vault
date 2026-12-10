import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constantTimeEqual,
  createMasterVaultCredentials,
  unlockMasterVault,
  generateSymmetricKeyBytes,
  encryptText,
  decryptText,
  encryptBytesWithKey,
  decryptBytesWithKey,
  generateNomineeKeyPair,
  decryptNomineePrivateKey,
  wrapShareForNominee,
  unwrapShareForNominee,
  sha256Hex,
} from './vaultCrypto';
import { splitSecret, combineShares } from './shamirService';

test('Master Vault PBKDF2 creation & unlock succeeds with right passphrase and rejects wrong passphrase', async () => {
  const creds = await createMasterVaultCredentials('Correct-Horse-Battery-Staple!', 50_000);
  const unlocked = await unlockMasterVault(
    'Correct-Horse-Battery-Staple!',
    creds.masterSaltB64,
    creds.passwordAuthHash,
    creds.encryptedMasterVaultKey,
    creds.masterKeyIvB64,
    50_000
  );
  assert.deepEqual(unlocked, creds.masterVaultKeyBytes);

  await assert.rejects(
    async () =>
      unlockMasterVault(
        'Wrong-Passphrase',
        creds.masterSaltB64,
        creds.passwordAuthHash,
        creds.encryptedMasterVaultKey,
        creds.masterKeyIvB64,
        50_000
      ),
    /Incorrect master passphrase/
  );
});

test('AES-256-GCM encrypts text and binary files and rejects tampered ciphertext', async () => {
  const dek = generateSymmetricKeyBytes();
  const enc = await encryptText('Confidential Will & Deed', dek);
  assert.notEqual(enc.ciphertextB64, 'Confidential Will & Deed');
  const plain = await decryptText(enc.ciphertextB64, enc.ivB64, dek);
  assert.equal(plain, 'Confidential Will & Deed');

  // Binary roundtrip + tamper test
  const fileBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 99, 100, 101]);
  const encBin = await encryptBytesWithKey(fileBytes, dek);
  const decBin = await decryptBytesWithKey(encBin.ciphertextBytes, encBin.ivB64, dek);
  assert.deepEqual(decBin, fileBytes);

  const tampered = new Uint8Array(encBin.ciphertextBytes);
  tampered[0] ^= 0xff;
  await assert.rejects(async () => decryptBytesWithKey(tampered, encBin.ivB64, dek));
});

test('End-to-end RSA-OAEP nominee share wrapping, unwrapping, and Shamir DEK reconstruction', async () => {
  const dek = generateSymmetricKeyBytes();
  const secretDoc = 'Property Deed Parcel #481-B — Private Transfer Key';
  const encryptedDoc = await encryptText(secretDoc, dek);

  const [nom1, nom2, nom3] = await Promise.all([
    generateNomineeKeyPair('nom1-secret', 20_000),
    generateNomineeKeyPair('nom2-secret', 20_000),
    generateNomineeKeyPair('nom3-secret', 20_000),
  ]);

  const splitRes = await splitSecret(dek, 3, 2);
  const wrapped1 = await wrapShareForNominee(splitRes.shares[0], nom1.publicKeyB64);
  const wrapped2 = await wrapShareForNominee(splitRes.shares[1], nom2.publicKeyB64);

  const priv1 = await decryptNomineePrivateKey(
    nom1.encryptedPrivateKeyBackup,
    nom1.privateKeyBackupIvB64,
    nom1.privateKeyBackupSaltB64,
    'nom1-secret',
    20_000
  );
  const priv2 = await decryptNomineePrivateKey(
    nom2.encryptedPrivateKeyBackup,
    nom2.privateKeyBackupIvB64,
    nom2.privateKeyBackupSaltB64,
    'nom2-secret',
    20_000
  );

  // Wrong passphrase fails
  await assert.rejects(
    async () =>
      decryptNomineePrivateKey(
        nom3.encryptedPrivateKeyBackup,
        nom3.privateKeyBackupIvB64,
        nom3.privateKeyBackupSaltB64,
        'wrong-pass',
        20_000
      ),
    /Invalid nominee recovery passphrase/
  );

  const share1 = await unwrapShareForNominee(wrapped1, priv1);
  const share2 = await unwrapShareForNominee(wrapped2, priv2);
  const reconstructedDek = await combineShares([share1, share2]);
  const recoveredPlain = await decryptText(
    encryptedDoc.ciphertextB64,
    encryptedDoc.ivB64,
    reconstructedDek
  );
  assert.equal(recoveredPlain, secretDoc);

  const digest = await sha256Hex('proof-certificate');
  assert.equal(digest.length, 64);
});

test('constantTimeEqual matches identical digests and rejects mismatched or different-length strings', () => {
  assert.equal(constantTimeEqual('abc123==', 'abc123=='), true);
  assert.equal(constantTimeEqual('abc123==', 'abc124=='), false);
  assert.equal(constantTimeEqual('short', 'shorter'), false);
  assert.equal(constantTimeEqual('', ''), true);
});
