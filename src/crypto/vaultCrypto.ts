/**
 * Aeterna Vault — Zero-Knowledge Client-Side Cryptographic Engine
 * Uses native WebCrypto API:
 *  - PBKDF2-SHA256 (600,000 iterations) for Master Key derivation
 *  - AES-256-GCM (random 12-byte IV, 128-bit auth tag) for text & binary payloads
 *  - RSA-OAEP (2048-bit, SHA-256) for asymmetric nominee Shamir share wrapping
 *  - SHA-256 for document checksums, key fingerprints, and audit integrity
 */

export const MASTER_PBKDF2_ITERATIONS = 600_000;
export const NOMINEE_BACKUP_PBKDF2_ITERATIONS = 150_000;
export const AES_GCM_IV_LENGTH = 12;
export const AES_GCM_TAG_LENGTH_BYTES = 16;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getSubtle(): SubtleCrypto {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('WebCrypto API (crypto.subtle) is unavailable in this runtime.');
  }
  return globalThis.crypto.subtle;
}

/**
 * Copies a Uint8Array view into a strict ArrayBuffer to satisfy TypeScript BufferSource typing.
 */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string provided.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const digest = await getSubtle().digest('SHA-256', toArrayBuffer(data));
  return new Uint8Array(digest);
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? textEncoder.encode(data) : data;
  return bytesToHex(await sha256Bytes(bytes));
}

export async function computePublicKeyFingerprint(publicKeyB64: string): Promise<string> {
  const hash = await sha256Bytes(base64ToBytes(publicKeyB64));
  const pairs: string[] = [];
  for (let i = 0; i < 12; i++) {
    pairs.push(hash[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return pairs.join(':');
}

/**
 * Generates a fresh 256-bit random Data Encryption Key (DEK) or Master Vault Key (MVK).
 */
export function generateSymmetricKeyBytes(): Uint8Array {
  return randomBytes(32);
}

/**
 * Derives a 256-bit AES-GCM Key Encryption Key (KEK) from a passphrase and salt via PBKDF2-SHA256.
 */
export async function deriveKeyEncryptionKey(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations: number = MASTER_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < 1) {
    throw new Error('Passphrase must not be empty.');
  }
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Computes a domain-separated password verification hash using PBKDF2-SHA256 + SHA-256
 * so the unlock screen can validate passphrases without exposing the KEK.
 */
export async function computeAuthHash(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations: number = MASTER_PBKDF2_ITERATIONS
): Promise<string> {
  const subtle = getSubtle();
  const domainSuffix = textEncoder.encode(':AETERNA_AUTH_VERIFY_V1');
  const authSalt = new Uint8Array(saltBytes.length + domainSuffix.length);
  authSalt.set(saltBytes, 0);
  authSalt.set(domainSuffix, saltBytes.length);

  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(authSalt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );

  const finalHash = await sha256Bytes(new Uint8Array(derivedBits));
  return bytesToBase64(finalHash);
}

export async function importAesGcmKey(rawKeyBytes: Uint8Array): Promise<CryptoKey> {
  if (rawKeyBytes.byteLength !== 32) {
    throw new Error(`Expected 32-byte AES-256 key, received ${rawKeyBytes.byteLength} bytes.`);
  }
  return getSubtle().importKey(
    'raw',
    toArrayBuffer(rawKeyBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface EncryptedBinaryResult {
  ciphertextBytes: Uint8Array;
  ivB64: string;
  authTagB64: string;
}

export interface EncryptedTextResult {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
}

/**
 * Encrypts raw bytes with AES-256-GCM using a freshly generated 12-byte random IV.
 */
export async function encryptBytesWithKey(
  plaintextBytes: Uint8Array,
  keyOrBytes: CryptoKey | Uint8Array
): Promise<EncryptedBinaryResult> {
  const key = keyOrBytes instanceof Uint8Array ? await importAesGcmKey(keyOrBytes) : keyOrBytes;
  const iv = randomBytes(AES_GCM_IV_LENGTH);
  const encryptedBuf = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), tagLength: 128 },
    key,
    toArrayBuffer(plaintextBytes)
  );
  const ciphertextBytes = new Uint8Array(encryptedBuf);
  const authTag = ciphertextBytes.slice(ciphertextBytes.byteLength - AES_GCM_TAG_LENGTH_BYTES);
  return {
    ciphertextBytes,
    ivB64: bytesToBase64(iv),
    authTagB64: bytesToBase64(authTag),
  };
}

/**
 * Decrypts AES-256-GCM ciphertext bytes (verifying the 128-bit GCM authentication tag).
 */
export async function decryptBytesWithKey(
  ciphertextBytes: Uint8Array,
  ivB64: string,
  keyOrBytes: CryptoKey | Uint8Array
): Promise<Uint8Array> {
  const key = keyOrBytes instanceof Uint8Array ? await importAesGcmKey(keyOrBytes) : keyOrBytes;
  const iv = base64ToBytes(ivB64);
  const decryptedBuf = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), tagLength: 128 },
    key,
    toArrayBuffer(ciphertextBytes)
  );
  return new Uint8Array(decryptedBuf);
}

/**
 * Encrypts a UTF-8 string with AES-256-GCM.
 */
export async function encryptText(
  plaintext: string,
  dekBytes: Uint8Array
): Promise<EncryptedTextResult> {
  const res = await encryptBytesWithKey(textEncoder.encode(plaintext), dekBytes);
  return {
    ciphertextB64: bytesToBase64(res.ciphertextBytes),
    ivB64: res.ivB64,
    authTagB64: res.authTagB64,
  };
}

/**
 * Decrypts an AES-256-GCM encrypted base64 string back to UTF-8.
 */
export async function decryptText(
  ciphertextB64: string,
  ivB64: string,
  dekBytes: Uint8Array
): Promise<string> {
  const plainBytes = await decryptBytesWithKey(base64ToBytes(ciphertextB64), ivB64, dekBytes);
  return textDecoder.decode(plainBytes);
}

/**
 * Wraps a 32-byte DEK using the Owner's 32-byte Master Vault Key via AES-256-GCM.
 */
export async function wrapDEK(
  dekBytes: Uint8Array,
  masterVaultKeyBytes: Uint8Array
): Promise<{ wrappedDekB64: string; wrappedDekIvB64: string }> {
  const res = await encryptBytesWithKey(dekBytes, masterVaultKeyBytes);
  return {
    wrappedDekB64: bytesToBase64(res.ciphertextBytes),
    wrappedDekIvB64: res.ivB64,
  };
}

/**
 * Unwraps a 32-byte DEK using the Owner's 32-byte Master Vault Key.
 */
export async function unwrapDEK(
  wrappedDekB64: string,
  wrappedDekIvB64: string,
  masterVaultKeyBytes: Uint8Array
): Promise<Uint8Array> {
  return decryptBytesWithKey(base64ToBytes(wrappedDekB64), wrappedDekIvB64, masterVaultKeyBytes);
}

/**
 * Initializes Master Vault Key cryptographic credentials from a user-chosen passphrase.
 */
export async function createMasterVaultCredentials(
  passphrase: string,
  iterations: number = MASTER_PBKDF2_ITERATIONS
): Promise<{
  masterVaultKeyBytes: Uint8Array;
  masterSaltB64: string;
  passwordAuthHash: string;
  encryptedMasterVaultKey: string;
  masterKeyIvB64: string;
  ownerPublicKeyB64: string;
  pbkdf2Iterations: number;
}> {
  const saltBytes = randomBytes(16);
  const [kek, passwordAuthHash, ownerKeyPair] = await Promise.all([
    deriveKeyEncryptionKey(passphrase, saltBytes, iterations),
    computeAuthHash(passphrase, saltBytes, iterations),
    getSubtle().generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['encrypt', 'decrypt']
    ),
  ]);

  const masterVaultKeyBytes = generateSymmetricKeyBytes();
  const wrapped = await encryptBytesWithKey(masterVaultKeyBytes, kek);
  const exportedPub = await getSubtle().exportKey('spki', ownerKeyPair.publicKey);

  return {
    masterVaultKeyBytes,
    masterSaltB64: bytesToBase64(saltBytes),
    passwordAuthHash,
    encryptedMasterVaultKey: bytesToBase64(wrapped.ciphertextBytes),
    masterKeyIvB64: wrapped.ivB64,
    ownerPublicKeyB64: bytesToBase64(new Uint8Array(exportedPub)),
    pbkdf2Iterations: iterations,
  };
}

/**
 * Constant-time UTF-8 string comparison to avoid timing side-channels on auth hash checks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Unlocks an existing Master Vault using the user's passphrase.
 * Throws if passphrase is invalid or ciphertext fails GCM tag verification.
 */
export async function unlockMasterVault(
  passphrase: string,
  masterSaltB64: string,
  passwordAuthHash: string,
  encryptedMasterVaultKey: string,
  masterKeyIvB64: string,
  iterations: number = MASTER_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const saltBytes = base64ToBytes(masterSaltB64);
  const candidateHash = await computeAuthHash(passphrase, saltBytes, iterations);
  if (!constantTimeEqual(candidateHash, passwordAuthHash)) {
    throw new Error('Incorrect master passphrase.');
  }
  const kek = await deriveKeyEncryptionKey(passphrase, saltBytes, iterations);
  return decryptBytesWithKey(base64ToBytes(encryptedMasterVaultKey), masterKeyIvB64, kek);
}

export interface GeneratedNomineeKeyMaterial {
  publicKeyB64: string;
  publicKeyFingerprint: string;
  encryptedPrivateKeyBackup: string;
  privateKeyBackupIvB64: string;
  privateKeyBackupSaltB64: string;
  pbkdf2Iterations: number;
}

/**
 * Generates a 2048-bit RSA-OAEP (SHA-256) asymmetric keypair for a nominee in-browser.
 * Public key is returned for server/vault storage; private key is encrypted with the nominee's passphrase.
 */
export async function generateNomineeKeyPair(
  nomineePassphrase: string,
  iterations: number = NOMINEE_BACKUP_PBKDF2_ITERATIONS
): Promise<GeneratedNomineeKeyMaterial> {
  if (!nomineePassphrase || nomineePassphrase.length < 4) {
    throw new Error('Nominee key passphrase must be at least 4 characters.');
  }
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['encrypt', 'decrypt']
  );

  const [spkiBuf, pkcs8Buf] = await Promise.all([
    subtle.exportKey('spki', keyPair.publicKey),
    subtle.exportKey('pkcs8', keyPair.privateKey),
  ]);

  const publicKeyB64 = bytesToBase64(new Uint8Array(spkiBuf));
  const publicKeyFingerprint = await computePublicKeyFingerprint(publicKeyB64);

  const backupSalt = randomBytes(16);
  const backupKek = await deriveKeyEncryptionKey(nomineePassphrase, backupSalt, iterations);
  const encryptedPriv = await encryptBytesWithKey(new Uint8Array(pkcs8Buf), backupKek);

  return {
    publicKeyB64,
    publicKeyFingerprint,
    encryptedPrivateKeyBackup: bytesToBase64(encryptedPriv.ciphertextBytes),
    privateKeyBackupIvB64: encryptedPriv.ivB64,
    privateKeyBackupSaltB64: bytesToBase64(backupSalt),
    pbkdf2Iterations: iterations,
  };
}

/**
 * Decrypts a nominee's encrypted PKCS8 private key backup using their passphrase.
 */
export async function decryptNomineePrivateKey(
  encryptedPrivateKeyBackup: string,
  privateKeyBackupIvB64: string,
  privateKeyBackupSaltB64: string,
  nomineePassphrase: string,
  iterations: number = NOMINEE_BACKUP_PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const saltBytes = base64ToBytes(privateKeyBackupSaltB64);
  const kek = await deriveKeyEncryptionKey(nomineePassphrase, saltBytes, iterations);
  try {
    return await decryptBytesWithKey(
      base64ToBytes(encryptedPrivateKeyBackup),
      privateKeyBackupIvB64,
      kek
    );
  } catch {
    throw new Error('Invalid nominee recovery passphrase — unable to decrypt private key.');
  }
}

/**
 * Encrypts a Shamir key share specifically for a nominee using their RSA-OAEP public key.
 */
export async function wrapShareForNominee(
  shareBytes: Uint8Array,
  nomineePublicKeyB64: string
): Promise<string> {
  const subtle = getSubtle();
  const publicKey = await subtle.importKey(
    'spki',
    toArrayBuffer(base64ToBytes(nomineePublicKeyB64)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );

  const encryptedBuf = await subtle.encrypt(
    { name: 'RSA-OAEP' },
    publicKey,
    toArrayBuffer(shareBytes)
  );
  return bytesToHex(new Uint8Array(encryptedBuf));
}

/**
 * Decrypts an RSA-OAEP wrapped Shamir share using the nominee's decrypted PKCS8 private key.
 */
export async function unwrapShareForNominee(
  encryptedShareHex: string,
  nomineePrivateKeyPkcs8: Uint8Array
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const privateKey = await subtle.importKey(
    'pkcs8',
    toArrayBuffer(nomineePrivateKeyPkcs8),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt']
  );

  const decryptedBuf = await subtle.decrypt(
    { name: 'RSA-OAEP' },
    privateKey,
    toArrayBuffer(hexToBytes(encryptedShareHex))
  );
  return new Uint8Array(decryptedBuf);
}

/**
 * Computes an integrity digest for an immutable audit log record.
 */
export async function computeAuditIntegrityHash(
  prevHash: string,
  actor: string,
  action: string,
  details: string,
  timestamp: number
): Promise<string> {
  return sha256Hex(`${prevHash}|${actor}|${action}|${details}|${timestamp}`);
}
