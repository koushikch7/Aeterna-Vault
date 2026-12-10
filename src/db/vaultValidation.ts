import type {
  NomineeRecord,
  ReleasePolicyRecord,
  VaultDatabaseState,
  VaultItemRecord,
} from '../types/vault.ts';

const VALID_ITEM_TYPES = new Set(['SECRET', 'NOTE', 'DOCUMENT', 'CONFESSION']);
const VALID_NOMINEE_STATUSES = new Set(['PENDING_KEY', 'VERIFIED', 'UNREACHABLE']);
const VALID_QUORUM_TYPES = new Set(['ALL', 'PERCENTAGE', 'CUSTOM_COUNT']);

const FORBIDDEN_SECRET_KEYS = [
  'plaintext',
  'plaintextTitle',
  'plaintextPayload',
  'secretValue',
  'masterPassphrase',
  'rawMasterKey',
  'privateKey',
  'decryptedPrivateKey',
];

export const VAULT_STATE_LIMITS = {
  vaultItems: 2000,
  nominees: 500,
  policies: 500,
  policyRules: 5000,
  nomineeKeyShares: 10000,
  claims: 500,
  votes: 2500,
  auditLogs: 5000,
  notifications: 2000,
} as const;

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validateEntityId(id: unknown): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(id);
}

/**
 * Linear-time Base64 syntax check safe for large encrypted binary payloads (no ReDoS risk).
 */
export function validateBase64Payload(b64: unknown): boolean {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) {
    return false;
  }
  const len = b64.length;
  let paddingSeen = false;
  for (let i = 0; i < len; i++) {
    const code = b64.charCodeAt(i);
    if (code === 61) {
      // '=' padding only valid in the final 1 or 2 bytes
      if (i < len - 2) return false;
      paddingSeen = true;
      continue;
    }
    if (paddingSeen) return false;
    const isAlphaNum =
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122) || // a-z
      (code >= 48 && code <= 57) || // 0-9
      code === 43 || // +
      code === 47; // /
    if (!isAlphaNum) return false;
  }
  return true;
}

function checkForbiddenSecretKeys(rec: Record<string, unknown>, context: string): ValidationResult {
  for (const key of FORBIDDEN_SECRET_KEYS) {
    if (key in rec && rec[key] !== undefined) {
      return {
        valid: false,
        error: `Zero-knowledge violation: field "${key}" is not allowed on server (${context}).`,
      };
    }
  }
  return { valid: true };
}

/**
 * Enforces zero-knowledge invariant on VaultItem payloads:
 * Rejects any request carrying unencrypted plaintext properties or missing AES-GCM fields.
 */
export function validateEncryptedVaultItem(item: unknown): ValidationResult {
  if (!item || typeof item !== 'object') {
    return { valid: false, error: 'Vault item must be a valid object.' };
  }
  const rec = item as Record<string, unknown>;

  const secretCheck = checkForbiddenSecretKeys(rec, 'vaultItem');
  if (!secretCheck.valid) return secretCheck;

  if (!validateEntityId(rec.id)) {
    return { valid: false, error: 'Vault item requires a valid id.' };
  }
  if (typeof rec.type !== 'string' || !VALID_ITEM_TYPES.has(rec.type)) {
    return { valid: false, error: 'Vault item type must be SECRET, NOTE, DOCUMENT, or CONFESSION.' };
  }

  const requiredStrings = [
    'encryptedTitleB64',
    'titleIvB64',
    'titleAuthTagB64',
    'encryptedPayloadB64',
    'payloadIvB64',
    'payloadAuthTagB64',
    'wrappedDekB64',
    'wrappedDekIvB64',
  ];
  for (const field of requiredStrings) {
    if (typeof rec[field] !== 'string' || !(rec[field] as string).trim()) {
      return { valid: false, error: `Missing required encrypted field: ${field}` };
    }
  }

  return { valid: true };
}

export function validateNomineeInput(nominee: unknown): ValidationResult {
  if (!nominee || typeof nominee !== 'object') {
    return { valid: false, error: 'Nominee must be a valid object.' };
  }
  const rec = nominee as Record<string, unknown>;
  const secretCheck = checkForbiddenSecretKeys(rec, 'nominee');
  if (!secretCheck.valid) return secretCheck;

  if (!validateEntityId(rec.id)) {
    return { valid: false, error: 'Nominee id is required and must be alphanumeric.' };
  }
  if (typeof rec.name !== 'string' || !rec.name.trim() || rec.name.length > 200) {
    return { valid: false, error: 'Nominee name is required (max 200 characters).' };
  }
  if (typeof rec.email !== 'string' || !rec.email.includes('@') || rec.email.length > 320) {
    return { valid: false, error: 'Valid nominee email is required.' };
  }
  if (typeof rec.status !== 'string' || !VALID_NOMINEE_STATUSES.has(rec.status)) {
    return { valid: false, error: 'Invalid nominee status.' };
  }
  return { valid: true };
}

export function validatePolicyInput(policy: unknown): ValidationResult {
  if (!policy || typeof policy !== 'object') {
    return { valid: false, error: 'Policy must be a valid object.' };
  }
  const rec = policy as Record<string, unknown>;
  if (!validateEntityId(rec.id)) {
    return { valid: false, error: 'Policy id is required and must be alphanumeric.' };
  }
  if (typeof rec.name !== 'string' || !rec.name.trim() || rec.name.length > 200) {
    return { valid: false, error: 'Policy name is required (max 200 characters).' };
  }
  if (typeof rec.inactivityDays !== 'number' || rec.inactivityDays < 1 || rec.inactivityDays > 3650) {
    return { valid: false, error: 'Inactivity threshold must be between 1 and 3650 days.' };
  }
  if (typeof rec.quorumType !== 'string' || !VALID_QUORUM_TYPES.has(rec.quorumType)) {
    return { valid: false, error: 'Invalid quorum type.' };
  }
  return { valid: true };
}

export function validateVaultStatePayload(state: unknown): ValidationResult {
  if (!state || typeof state !== 'object') {
    return { valid: false, error: 'Vault state must be a JSON object.' };
  }
  const s = state as Partial<VaultDatabaseState> & Record<string, unknown>;
  if (!Array.isArray(s.vaultItems) || !Array.isArray(s.nominees) || !Array.isArray(s.policies)) {
    return { valid: false, error: 'Vault state must include vaultItems, nominees, and policies arrays.' };
  }

  if (s.user && typeof s.user === 'object') {
    const userSecretCheck = checkForbiddenSecretKeys(s.user as unknown as Record<string, unknown>, 'user');
    if (!userSecretCheck.valid) return userSecretCheck;
  }

  // Enforce strict array ceilings to prevent payload amplification DoS
  const boundedCollections: Array<[keyof typeof VAULT_STATE_LIMITS, unknown]> = [
    ['vaultItems', s.vaultItems],
    ['nominees', s.nominees],
    ['policies', s.policies],
    ['policyRules', s.policyRules],
    ['nomineeKeyShares', s.nomineeKeyShares],
    ['claims', s.claims],
    ['votes', s.votes],
    ['auditLogs', s.auditLogs],
    ['notifications', s.notifications],
  ];
  for (const [key, collection] of boundedCollections) {
    if (Array.isArray(collection) && collection.length > VAULT_STATE_LIMITS[key]) {
      return {
        valid: false,
        error: `Collection "${key}" exceeds maximum allowed size (${VAULT_STATE_LIMITS[key]}).`,
      };
    }
  }

  for (const item of s.vaultItems as VaultItemRecord[]) {
    const check = validateEncryptedVaultItem(item);
    if (!check.valid) return check;
  }
  for (const nom of s.nominees as NomineeRecord[]) {
    const check = validateNomineeInput(nom);
    if (!check.valid) return check;
  }
  for (const pol of s.policies as ReleasePolicyRecord[]) {
    const check = validatePolicyInput(pol);
    if (!check.valid) return check;
  }

  return { valid: true };
}

export function validateBlobId(blobId: string): boolean {
  return typeof blobId === 'string' && /^[a-zA-Z0-9._-]{3,160}$/.test(blobId);
}
