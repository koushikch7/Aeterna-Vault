import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSecret, combineShares, combineHexShares } from './shamirService';
import { generateSymmetricKeyBytes, encryptText, decryptText } from './vaultCrypto';

test('Shamir 3-of-4 split reconstructs exact 256-bit DEK from any 3 shares', async () => {
  const dek = generateSymmetricKeyBytes();
  const res = await splitSecret(dek, 4, 3);

  assert.equal(res.scheme, 'SHAMIR_GF256');
  assert.equal(res.shares.length, 4);
  assert.equal(res.thresholdK, 3);

  const reconstructedA = await combineShares([res.shares[0], res.shares[1], res.shares[2]]);
  const reconstructedB = await combineShares([res.shares[1], res.shares[2], res.shares[3]]);
  const reconstructedHex = await combineHexShares([
    res.sharesHex[0],
    res.sharesHex[2],
    res.sharesHex[3],
  ]);

  assert.deepEqual(reconstructedA, dek);
  assert.deepEqual(reconstructedB, dek);
  assert.deepEqual(reconstructedHex, dek);
});

test('Shamir 3-of-4 split CANNOT decrypt AES-256-GCM payload with only 2 shares', async () => {
  const dek = generateSymmetricKeyBytes();
  const encrypted = await encryptText('Top-secret estate seed phrase', dek);
  const res = await splitSecret(dek, 4, 3);

  const wrongKey = await combineShares([res.shares[0], res.shares[1]]);
  assert.notDeepEqual(wrongKey, dek);

  await assert.rejects(
    async () => decryptText(encrypted.ciphertextB64, encrypted.ivB64, wrongKey),
    /OperationError|authentication|decrypt|tag/i
  );
});

test('Shamir 2-of-2 unanimous split rejects single share reconstruction', async () => {
  const dek = generateSymmetricKeyBytes();
  const res = await splitSecret(dek, 2, 2);

  await assert.rejects(async () => combineShares([res.shares[0]]), /Insufficient shares/);

  const reconstructed = await combineShares([res.shares[0], res.shares[1]]);
  assert.deepEqual(reconstructed, dek);
});

test('Single-nominee 1-of-1 key passes through cleanly and rejects invalid thresholds', async () => {
  const dek = generateSymmetricKeyBytes();
  const res = await splitSecret(dek, 1, 1);
  assert.equal(res.scheme, 'DIRECT_SINGLE_KEY');
  const recovered = await combineShares([res.shares[0]]);
  assert.deepEqual(recovered, dek);

  await assert.rejects(async () => splitSecret(dek, 3, 4), /thresholdK/);
  await assert.rejects(async () => splitSecret(new Uint8Array(16), 3, 2), /32-byte/);
});
