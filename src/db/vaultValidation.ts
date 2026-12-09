import type {
  NomineeRecord,
  ReleasePolicyRecord,
  VaultDatabaseState,
  VaultItemRecord,
} from '../types/vault.ts';

const VALID_ITEM_TYPES = new Set(['SECRET', 'NOTE', 'DOCUMENT', 'CONFESSION']);
const VALID_NOMINEE_STATUSES = new Set(['PENDING_KEY', 'VERIFIED', 'UNREACHABLE']);
const VALID_QUORUM_TYPES = new Set(['ALL', 'PERCENTAGE', 'CUSTOM_COUNT']);

export interface ValidationResult {
  valid: boolean;
  error?: string;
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

  // Reject forbidden plaintext fields so raw secrets can never be stored on the server
  const forbiddenKeys = ['plaintext', 'plaintextTitle', 'plaintextPayload', 'secretValue', 'masterPassphrase'];
  for (const key of forbiddenKeys) {
    if (key in rec && rec[key] !== undefined) {
      return { valid: false, error: `Zero-knowledge violation: field "${key}" is not allowed on server.` };
    }
  }

  if (typeof rec.id !== 'string' || !rec.id.trim()) {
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
  if (typeof rec.id !== 'string' || !rec.id.trim()) {
    return { valid: false, error: 'Nominee id is required.' };
  }
  if (typeof rec.name !== 'string' || !rec.name.trim()) {
    return { valid: false, error: 'Nominee name is required.' };
  }
  if (typeof rec.email !== 'string' || !rec.email.includes('@')) {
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
  if (typeof rec.id !== 'string' || !rec.id.trim()) {
    return { valid: false, error: 'Policy id is required.' };
  }
  if (typeof rec.name !== 'string' || !rec.name.trim()) {
    return { valid: false, error: 'Policy name is required.' };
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
  const s = state as Partial<VaultDatabaseState>;
  if (!Array.isArray(s.vaultItems) || !Array.isArray(s.nominees) || !Array.isArray(s.policies)) {
    return { valid: false, error: 'Vault state must include vaultItems, nominees, and policies arrays.' };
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
