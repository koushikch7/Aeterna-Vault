import { combine, split } from 'shamir-secret-sharing';
import { bytesToHex, hexToBytes } from './vaultCrypto';

/**
 * Aeterna Vault — Shamir's Secret Sharing Service (GF(2^8))
 * Wraps the audited `shamir-secret-sharing` library to split 256-bit AES DEKs
 * into N cryptographic shares requiring K shares to reconstruct.
 */

export interface SplitSecretResult {
  shares: Uint8Array[];
  sharesHex: string[];
  totalShares: number;
  thresholdK: number;
  scheme: 'SHAMIR_GF256' | 'DIRECT_SINGLE_KEY';
}

/**
 * Splits a 32-byte Data Encryption Key (DEK) into `totalShares` shares
 * with cryptographic reconstruction threshold `thresholdK`.
 *
 * - For thresholdK >= 2 and totalShares >= 2: uses true GF(2^8) Shamir Secret Sharing
 *   via `shamir-secret-sharing` (producing 33-byte shares for 32-byte DEKs).
 * - For thresholdK === 1 (e.g. 1-of-1 single nominee policy): returns direct 32-byte
 *   key copies so each nominee's RSA-OAEP wrapped share still unwraps cleanly.
 */
export async function splitSecret(
  dekBytes: Uint8Array,
  totalShares: number,
  thresholdK: number
): Promise<SplitSecretResult> {
  if (!(dekBytes instanceof Uint8Array) || dekBytes.byteLength !== 32) {
    throw new Error('DEK must be an exact 32-byte (256-bit) Uint8Array.');
  }
  if (!Number.isInteger(totalShares) || totalShares < 1 || totalShares > 255) {
    throw new Error('totalShares must be an integer between 1 and 255.');
  }
  if (!Number.isInteger(thresholdK) || thresholdK < 1 || thresholdK > totalShares) {
    throw new Error(
      `thresholdK (${thresholdK}) must be an integer between 1 and totalShares (${totalShares}).`
    );
  }

  if (thresholdK === 1) {
    const shares = Array.from({ length: totalShares }, () => new Uint8Array(dekBytes));
    return {
      shares,
      sharesHex: shares.map(bytesToHex),
      totalShares,
      thresholdK: 1,
      scheme: 'DIRECT_SINGLE_KEY',
    };
  }

  // True Shamir's Secret Sharing over GF(2^8)
  const shares = await split(dekBytes, totalShares, thresholdK);
  return {
    shares,
    sharesHex: shares.map(bytesToHex),
    totalShares,
    thresholdK,
    scheme: 'SHAMIR_GF256',
  };
}

/**
 * Reconstructs a 32-byte DEK from K (or more) decrypted shares.
 * Rejects insufficient shares for Shamir-split keys (33-byte shares require >= 2 shares).
 * Note: For a K-of-N Shamir split where K >= 3, supplying fewer than K shares produces
 * mathematically unrelated bytes that fail AES-256-GCM 128-bit authentication tag checks.
 */
export async function combineShares(shares: Uint8Array[]): Promise<Uint8Array> {
  if (!Array.isArray(shares) || shares.length === 0) {
    throw new Error('At least one share is required to reconstruct a DEK.');
  }

  // Direct 1-of-N key (exact 32 bytes, not Shamir-indexed 33 bytes)
  if (shares.length === 1) {
    if (shares[0].byteLength === 32) {
      return new Uint8Array(shares[0]);
    }
    throw new Error(
      'Insufficient shares: Shamir-split keys require at least 2 shares to reconstruct.'
    );
  }

  // If all shares are 32-byte direct copies (threshold = 1), return the key
  if (shares.every((s) => s.byteLength === 32)) {
    return new Uint8Array(shares[0]);
  }

  // Validate consistent Shamir share byte lengths (33 bytes for 32-byte secret)
  const expectedLen = shares[0].byteLength;
  if (expectedLen < 33 || shares.some((s) => s.byteLength !== expectedLen)) {
    throw new Error('Malformed or mismatched Shamir share lengths.');
  }

  return combine(shares);
}

export async function combineHexShares(sharesHex: string[]): Promise<Uint8Array> {
  const byteShares = sharesHex.map(hexToBytes);
  return combineShares(byteShares);
}
