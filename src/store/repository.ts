import { splitSecret } from '../crypto/shamirService';
import {
  computeAuditIntegrityHash,
  createMasterVaultCredentials,
  encryptBytesWithKey,
  encryptText,
  generateNomineeKeyPair,
  generateSymmetricKeyBytes,
  sha256Hex,
  unwrapDEK,
  wrapDEK,
  wrapShareForNominee,
} from '../crypto/vaultCrypto';
import { calculateRequiredQuorum, MS_PER_DAY } from '../engine/escalationEngine';
import type {
  AuditLogEntry,
  NomineeKeyShare,
  NomineeRecord,
  PolicyItemRule,
  ReleasePolicyRecord,
  StorageAdapter,
  VaultDatabaseState,
  VaultItemPayload,
  VaultItemRecord,
  VaultItemType,
} from '../types/vault';

const IDB_NAME = 'aeterna_vault_idb_v1';
const IDB_VERSION = 1;
const STORE_STATE = 'vault_state';
const STORE_BLOBS = 'encrypted_blobs';
const STATE_KEY = 'primary_state';
const LS_FALLBACK_KEY = 'aeterna_vault_state_fallback_v1';

export const DEMO_MASTER_PASSPHRASE = 'Aeterna-Demo-Vault-2026!';

export function createEmptyState(): VaultDatabaseState {
  return {
    version: 1,
    user: null,
    vaultItems: [],
    nominees: [],
    policies: [],
    policyRules: [],
    nomineeKeyShares: [],
    claims: [],
    votes: [],
    auditLogs: [],
    notifications: [],
    simulatedClockOffsetDays: 0,
  };
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE);
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export class IndexedDBRepository implements StorageAdapter {
  private memoryBlobs = new Map<string, Uint8Array>();

  async loadState(): Promise<VaultDatabaseState> {
    try {
      const db = await openVaultDB();
      const loaded = await new Promise<VaultDatabaseState | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readonly');
        const store = tx.objectStore(STORE_STATE);
        const req = store.get(STATE_KEY);
        req.onsuccess = () => resolve(req.result as VaultDatabaseState | undefined);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (loaded) return loaded;
    } catch {
      // Fallback to localStorage if IndexedDB is restricted
      try {
        const raw = localStorage.getItem(LS_FALLBACK_KEY);
        if (raw) return JSON.parse(raw) as VaultDatabaseState;
      } catch {
        // Ignore storage read failure
      }
    }
    return createEmptyState();
  }

  async saveState(state: VaultDatabaseState): Promise<void> {
    try {
      const db = await openVaultDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        const store = tx.objectStore(STORE_STATE);
        const req = store.put(state, STATE_KEY);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      db.close();
    } catch {
      try {
        localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
      } catch {
        // Ignore quota error
      }
    }
  }

  async saveEncryptedBlob(blobId: string, bytes: Uint8Array): Promise<void> {
    this.memoryBlobs.set(blobId, bytes);
    try {
      const db = await openVaultDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readwrite');
        const store = tx.objectStore(STORE_BLOBS);
        const req = store.put(bytes, blobId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      db.close();
    } catch {
      // Kept in memory fallback
    }
  }

  async loadEncryptedBlob(blobId: string): Promise<Uint8Array | null> {
    try {
      const db = await openVaultDB();
      const result = await new Promise<Uint8Array | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readonly');
        const store = tx.objectStore(STORE_BLOBS);
        const req = store.get(blobId);
        req.onsuccess = () => resolve(req.result as Uint8Array | undefined);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (result) {
        return result instanceof Uint8Array ? result : new Uint8Array(result);
      }
    } catch {
      // Fallback
    }
    return this.memoryBlobs.get(blobId) ?? null;
  }

  async deleteEncryptedBlob(blobId: string): Promise<void> {
    this.memoryBlobs.delete(blobId);
    try {
      const db = await openVaultDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, 'readwrite');
        const store = tx.objectStore(STORE_BLOBS);
        const req = store.delete(blobId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      db.close();
    } catch {
      // Ignore
    }
  }

  async clearAll(): Promise<void> {
    this.memoryBlobs.clear();
    try {
      localStorage.removeItem(LS_FALLBACK_KEY);
    } catch {
      // Ignore
    }
    try {
      const db = await openVaultDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_STATE, STORE_BLOBS], 'readwrite');
        tx.objectStore(STORE_STATE).clear();
        tx.objectStore(STORE_BLOBS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Ignore
    }
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export class CloudApiRepository implements StorageAdapter {
  private tokenProvider: () => Promise<string | null>;

  constructor(tokenProvider: () => Promise<string | null>) {
    this.tokenProvider = tokenProvider;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const token = await this.tokenProvider();
    if (!token) {
      throw new Error('Sign in required to access your synced vault.');
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }

  async loadState(): Promise<VaultDatabaseState> {
    const headers = await this.authHeaders();
    const res = await fetch('/api/vault/state', { method: 'GET', headers });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to load vault data from your account.');
    }
    return (await res.json()) as VaultDatabaseState;
  }

  async saveState(state: VaultDatabaseState): Promise<void> {
    const headers = await this.authHeaders();
    const res = await fetch('/api/vault/state', {
      method: 'PUT',
      headers,
      body: JSON.stringify(state),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to save vault changes.');
    }
  }

  async saveEncryptedBlob(blobId: string, bytes: Uint8Array): Promise<void> {
    const headers = await this.authHeaders();
    const res = await fetch(`/api/vault/blobs/${encodeURIComponent(blobId)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        ciphertextB64: uint8ToBase64(bytes),
        sizeBytes: bytes.byteLength,
      }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to upload encrypted document.');
    }
  }

  async loadEncryptedBlob(blobId: string): Promise<Uint8Array | null> {
    const headers = await this.authHeaders();
    const res = await fetch(`/api/vault/blobs/${encodeURIComponent(blobId)}`, {
      method: 'GET',
      headers,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to retrieve encrypted document.');
    }
    const data = (await res.json()) as { ciphertextB64: string };
    return base64ToUint8(data.ciphertextB64);
  }

  async deleteEncryptedBlob(blobId: string): Promise<void> {
    const headers = await this.authHeaders();
    const res = await fetch(`/api/vault/blobs/${encodeURIComponent(blobId)}`, {
      method: 'DELETE',
      headers,
    });
    if (!res.ok && res.status !== 404) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to remove encrypted document.');
    }
  }

  async clearAll(): Promise<void> {
    const headers = await this.authHeaders();
    const res = await fetch('/api/vault/state', {
      method: 'DELETE',
      headers,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Unable to clear vault.');
    }
  }
}

export class AdaptiveVaultRepository implements StorageAdapter {
  private localAdapter = new IndexedDBRepository();
  private cloudAdapter: CloudApiRepository | null = null;

  useCloudTokenProvider(tokenProvider: () => Promise<string | null>): void {
    this.cloudAdapter = new CloudApiRepository(tokenProvider);
  }

  useLocalStorage(): void {
    this.cloudAdapter = null;
  }

  isCloudMode(): boolean {
    return this.cloudAdapter !== null;
  }

  private get active(): StorageAdapter {
    return this.cloudAdapter ?? this.localAdapter;
  }

  loadState(): Promise<VaultDatabaseState> {
    return this.active.loadState();
  }

  saveState(state: VaultDatabaseState): Promise<void> {
    return this.active.saveState(state);
  }

  saveEncryptedBlob(blobId: string, bytes: Uint8Array): Promise<void> {
    return this.active.saveEncryptedBlob(blobId, bytes);
  }

  loadEncryptedBlob(blobId: string): Promise<Uint8Array | null> {
    return this.active.loadEncryptedBlob(blobId);
  }

  deleteEncryptedBlob(blobId: string): Promise<void> {
    return this.active.deleteEncryptedBlob(blobId);
  }

  clearAll(): Promise<void> {
    return this.active.clearAll();
  }
}

export const vaultRepository = new AdaptiveVaultRepository();

export async function appendAuditEntry(
  existingLogs: AuditLogEntry[],
  userId: string,
  actor: string,
  actorRole: AuditLogEntry['actorRole'],
  action: string,
  details: string,
  timestamp: number
): Promise<AuditLogEntry[]> {
  const prevHash = existingLogs.length > 0 ? existingLogs[0].integrityHash : 'GENESIS_00000000';
  const integrityHash = await computeAuditIntegrityHash(prevHash, actor, action, details, timestamp);
  const entry: AuditLogEntry = {
    id: `aud_${timestamp}_${Math.random().toString(36).slice(2, 8)}`,
    userId,
    actor,
    actorRole,
    action,
    details,
    timestamp,
    integrityHash,
  };
  return [entry, ...existingLogs];
}

/**
 * Encrypts a VaultItem client-side using a fresh 256-bit DEK and wraps the DEK with the Master Vault Key.
 */
export async function createEncryptedVaultItem(params: {
  id?: string;
  userId: string;
  type: VaultItemType;
  title: string;
  payload: VaultItemPayload;
  masterVaultKeyBytes: Uint8Array;
  nowMs: number;
  file?: {
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
  };
  storage: StorageAdapter;
}): Promise<VaultItemRecord> {
  const itemId = params.id ?? `itm_${params.nowMs}_${Math.random().toString(36).slice(2, 7)}`;
  const dekBytes = generateSymmetricKeyBytes();

  const [encTitle, encPayload, wrapped] = await Promise.all([
    encryptText(params.title, dekBytes),
    encryptText(JSON.stringify(params.payload), dekBytes),
    wrapDEK(dekBytes, params.masterVaultKeyBytes),
  ]);

  let fileMeta: VaultItemRecord['fileMeta'];
  if (params.file) {
    const [encFile, fileHash] = await Promise.all([
      encryptBytesWithKey(params.file.bytes, dekBytes),
      sha256Hex(params.file.bytes),
    ]);
    const blobId = `blob_${itemId}_${params.nowMs}`;
    await params.storage.saveEncryptedBlob(blobId, encFile.ciphertextBytes);
    fileMeta = {
      fileName: params.file.fileName,
      mimeType: params.file.mimeType,
      sizeBytes: params.file.bytes.byteLength,
      blobId,
      fileIvB64: encFile.ivB64,
      fileAuthTagB64: encFile.authTagB64,
      sha256Hex: fileHash,
    };
  }

  return {
    id: itemId,
    userId: params.userId,
    type: params.type,
    encryptedTitleB64: encTitle.ciphertextB64,
    titleIvB64: encTitle.ivB64,
    titleAuthTagB64: encTitle.authTagB64,
    encryptedPayloadB64: encPayload.ciphertextB64,
    payloadIvB64: encPayload.ivB64,
    payloadAuthTagB64: encPayload.authTagB64,
    wrappedDekB64: wrapped.wrappedDekB64,
    wrappedDekIvB64: wrapped.wrappedDekIvB64,
    fileMeta,
    createdAt: params.nowMs,
    updatedAt: params.nowMs,
  };
}

/**
 * Unwraps each linked Vault Item's DEK using the Owner's Master Key, splits it into N shares
 * with threshold K via `shamirService.ts`, and wraps each share with the assigned verified nominee's
 * RSA-OAEP public key.
 */
export async function distributePolicyKeyShares(params: {
  policy: ReleasePolicyRecord;
  policyRules: PolicyItemRule[];
  vaultItems: VaultItemRecord[];
  nominees: NomineeRecord[];
  masterVaultKeyBytes: Uint8Array;
  nowMs: number;
}): Promise<NomineeKeyShare[]> {
  const verifiedNominees = params.nominees.filter(
    (n) =>
      params.policy.assignedNomineeIds.includes(n.id) &&
      n.status === 'VERIFIED' &&
      Boolean(n.publicKeyB64)
  );

  if (verifiedNominees.length === 0) return [];

  const totalShares = verifiedNominees.length;
  const thresholdK = calculateRequiredQuorum(
    totalShares,
    params.policy.quorumType,
    params.policy.quorumPercent,
    params.policy.customThresholdCount
  );

  const linkedItemIds = Array.from(
    new Set(
      params.policyRules
        .filter((r) => r.policyId === params.policy.id)
        .map((r) => r.vaultItemId)
    )
  );

  const generatedShares: NomineeKeyShare[] = [];

  for (const itemId of linkedItemIds) {
    const item = params.vaultItems.find((v) => v.id === itemId);
    if (!item) continue;

    const dekBytes = await unwrapDEK(
      item.wrappedDekB64,
      item.wrappedDekIvB64,
      params.masterVaultKeyBytes
    );
    const splitResult = await splitSecret(dekBytes, totalShares, thresholdK);

    for (let i = 0; i < verifiedNominees.length; i++) {
      const nominee = verifiedNominees[i];
      const encryptedShareHex = await wrapShareForNominee(
        splitResult.shares[i],
        nominee.publicKeyB64!
      );

      generatedShares.push({
        id: `shr_${params.policy.id}_${item.id}_${nominee.id}`,
        policyId: params.policy.id,
        vaultItemId: item.id,
        nomineeId: nominee.id,
        shareIndex: i + 1,
        totalShares,
        thresholdK,
        encryptedShareHex,
        createdAt: params.nowMs,
      });
    }
  }

  return generatedShares;
}

/**
 * Generates a valid, self-contained minimal PDF binary document in-browser
 * so the seeded Demo Property Deed & Will renders cleanly in the in-browser PDF previewer.
 */
function buildMinimalPdfBytes(title: string, lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const textCommands = [
    'BT',
    '/F1 18 Tf',
    '54 740 Td',
    `(${esc(title)}) Tj`,
    '/F1 11 Tf',
    '0 -28 Td',
    ...lines.flatMap((line) => [`(${esc(line)}) Tj`, '0 -18 Td']),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${textCommands.length} >>\nstream\n${textCommands}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

/**
 * Seeds a complete, cryptographically authentic Demo Persona ("Elena Vance")
 * with real PBKDF2-600k Master Key, AES-256-GCM encrypted items + PDF document,
 * 4 RSA-OAEP verified nominees, 2 Release Policies, and real Shamir-split key shares.
 */
export async function seedDemoPersona(
  storage: StorageAdapter = vaultRepository
): Promise<{ state: VaultDatabaseState; masterVaultKeyBytes: Uint8Array }> {
  await storage.clearAll();
  const nowMs = Date.now();
  const lastCheckInAt = nowMs - 18 * MS_PER_DAY; // 18 days ago -> 12d left on 30d policy, 72d on 90d policy
  const userId = 'usr_elena_vance';

  const creds = await createMasterVaultCredentials(DEMO_MASTER_PASSPHRASE);
  const masterVaultKeyBytes = creds.masterVaultKeyBytes;

  const user = {
    id: userId,
    fullName: 'Elena Vance',
    email: 'elena.vance@example.com',
    phone: '+1 (415) 555-0192',
    passwordAuthHash: creds.passwordAuthHash,
    masterSaltB64: creds.masterSaltB64,
    pbkdf2Iterations: creds.pbkdf2Iterations,
    encryptedMasterVaultKey: creds.encryptedMasterVaultKey,
    masterKeyIvB64: creds.masterKeyIvB64,
    publicKeyB64: creds.ownerPublicKeyB64,
    lastCheckInAt,
    status: 'ACTIVE' as const,
    createdAt: nowMs - 180 * MS_PER_DAY,
  };

  // Generate real 2048-bit RSA-OAEP keypairs for 4 nominees in parallel
  const nomineeSeeds = [
    {
      id: 'nom_marcus',
      name: 'Marcus Vance',
      email: 'marcus.vance@example.com',
      phone: '+1 (415) 555-0148',
      relationship: 'Spouse',
      roleTag: 'Primary Executor',
      passphrase: 'marcus-recovery-key',
    },
    {
      id: 'nom_priya',
      name: 'Priya Nair',
      email: 'priya.nair@example.com',
      phone: '+1 (212) 555-0174',
      relationship: 'Sister',
      roleTag: 'Co-Trustee',
      passphrase: 'priya-recovery-key',
    },
    {
      id: 'nom_david',
      name: 'David Chen, Esq.',
      email: 'd.chen@vancecounsel.example.com',
      phone: '+1 (415) 555-0183',
      relationship: 'Estate Attorney',
      roleTag: 'Legal Counsel',
      passphrase: 'david-recovery-key',
    },
    {
      id: 'nom_claire',
      name: 'Claire Laurent',
      email: 'claire.laurent@example.com',
      phone: '+44 20 7946 0921',
      relationship: 'Lifelong Confidant',
      roleTag: 'Witness & Archivist',
      passphrase: 'claire-recovery-key',
    },
  ];

  const generatedNomKeys = await Promise.all(
    nomineeSeeds.map((n) => generateNomineeKeyPair(n.passphrase, 60_000))
  );

  const nominees: NomineeRecord[] = nomineeSeeds.map((seed, idx) => ({
    id: seed.id,
    userId,
    name: seed.name,
    email: seed.email,
    phone: seed.phone,
    relationship: seed.relationship,
    roleTag: seed.roleTag,
    publicKeyB64: generatedNomKeys[idx].publicKeyB64,
    publicKeyFingerprint: generatedNomKeys[idx].publicKeyFingerprint,
    encryptedPrivateKeyBackup: generatedNomKeys[idx].encryptedPrivateKeyBackup,
    privateKeyBackupIvB64: generatedNomKeys[idx].privateKeyBackupIvB64,
    privateKeyBackupSaltB64: generatedNomKeys[idx].privateKeyBackupSaltB64,
    demoPassphraseHint: seed.passphrase,
    status: 'VERIFIED',
    lastVerifiedAt: nowMs - (12 + idx * 5) * MS_PER_DAY,
    invitedAt: nowMs - 140 * MS_PER_DAY,
  }));

  // Build real minimal PDF documents to encrypt as binary blobs in IndexedDB
  const deedPdfBytes = buildMinimalPdfBytes('RECORDED PROPERTY DEED — PARCEL 481-B', [
    'Grantor: Elena Vance Revocable Living Trust',
    'Property Address: 742 Alder Ridge Road, Mill Valley, CA 94941',
    'Marin County Recorder Instrument No.: 2024-0049182',
    'Escrow Custodian: Pacific Fidelity Title (Vault Drawer #19)',
    'Transfer Instruction: Convey fee simple title jointly to Marcus Vance and Priya Nair.',
    'Notarized Digital Copy — Encrypted Client-Side with AES-256-GCM.',
  ]);

  const willPdfBytes = buildMinimalPdfBytes('LAST WILL & TESTAMENT — SUMMARY SCHEDULE', [
    'Testator: Elena Vance',
    'Original Wet-Ink Execution Date: October 14, 2025',
    'Primary Executor: Marcus Vance | Legal Custodian: David Chen, Esq.',
    'Safe Deposit Box Location: First Republic Vault #408-A, San Francisco',
    'Digital Assets Directive: Transfer hardware wallet custody per Secret Schedule A.',
  ]);

  // Create 6 encrypted Vault Items across all 4 categories
  const item1 = await createEncryptedVaultItem({
    id: 'itm_hardware_wallet',
    userId,
    type: 'SECRET',
    title: 'Cold-Storage Treasury & Bank Vault PINs',
    payload: {
      summary: 'Hardware wallet recovery passphrase, safe deposit access code, and brokerage custodian PIN.',
      tags: ['Finance', 'Hardware Wallet', 'Tier-1'],
      secretFields: [
        { id: 'f1', label: 'Hardware Wallet 24-Word Seed Vault ID', value: 'LEDGER-STAX-8841-ALPHA', masked: false },
        { id: 'f2', label: 'BIP-39 Passphrase (25th Word)', value: 'obsidian-cedar-harbor-914', masked: true },
        { id: 'f3', label: 'Safe Deposit Box #408-A PIN', value: '7391-4402', masked: true },
        { id: 'f4', label: 'Fidelity Private Client Support Code', value: '882014-EV', masked: true },
      ],
      secretNotes: 'Physical steel backup plate is stored inside the Marin County home fireproof floor safe.',
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 40 * MS_PER_DAY,
    storage,
  });

  const item2 = await createEncryptedVaultItem({
    id: 'itm_property_deed',
    userId,
    type: 'DOCUMENT',
    title: 'Mill Valley Residence — Recorded Property Deed',
    payload: {
      summary: 'Certified copy of Marin County recorded deed and trust transfer instructions.',
      tags: ['Real Estate', 'Property Deed', 'Trust'],
      documentDescription: 'Recorded parcel 481-B title deed with escrow custody references for Spouse and Sister.',
    },
    file: {
      fileName: 'Mill_Valley_Property_Deed_481B.pdf',
      mimeType: 'application/pdf',
      bytes: deedPdfBytes,
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 38 * MS_PER_DAY,
    storage,
  });

  const item3 = await createEncryptedVaultItem({
    id: 'itm_last_will',
    userId,
    type: 'DOCUMENT',
    title: 'Last Will & Testament — Executed Schedule',
    payload: {
      summary: 'Signed estate distribution summary and attorney custodian directive.',
      tags: ['Legal', 'Will', 'Estate'],
      documentDescription: 'Primary testamentary document shared with all four estate nominees upon release.',
    },
    file: {
      fileName: 'Elena_Vance_Last_Will_Schedule.pdf',
      mimeType: 'application/pdf',
      bytes: willPdfBytes,
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 35 * MS_PER_DAY,
    storage,
  });

  const item4 = await createEncryptedVaultItem({
    id: 'itm_funeral_note',
    userId,
    type: 'NOTE',
    title: 'Memorial Wishes & Family Care Instructions',
    payload: {
      summary: 'Personal wishes for memorial gathering, charitable scholarship fund, and pet care.',
      tags: ['Family', 'Wishes', 'Personal'],
      markdownBody: `Dearest Marcus, Priya, David, and Claire,\n\nIf you are reading this, thank you for carrying out these instructions with grace.\n\n1. Memorial Gathering: Keep it quiet and outdoors near the Muir Woods overlook—no formal reception hall. Play Arvo Pärt's Spiegel im Spiegel.\n2. Scholarship Endowment: Allocate 15% of the brokerage liquidity reserve to the Marin Community Architecture Fellowship.\n3. Our dog Milo: Marcus has primary care; Priya is named secondary guardian with the veterinary account pre-funded.\n\nWith gratitude,\nElena`,
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 30 * MS_PER_DAY,
    storage,
  });

  const item5 = await createEncryptedVaultItem({
    id: 'itm_medical_directive',
    userId,
    type: 'SECRET',
    title: 'Emergency Hospital & Insurance Credentials',
    payload: {
      summary: 'Advance medical directive reference, blood type, insurer portal credentials, and physician contact.',
      tags: ['Medical', 'Emergency', 'Hospital'],
      secretFields: [
        { id: 'm1', label: 'UCSF Medical Record Number', value: 'MRN-4902-7781', masked: false },
        { id: 'm2', label: 'Advance Healthcare Directive Registry PIN', value: 'CA-AHD-61920', masked: true },
        { id: 'm3', label: 'Primary Care Physician Direct Line', value: 'Dr. Hannah Morales · +1 (415) 555-0126', masked: false },
      ],
      secretNotes: 'Authorized for rapid release in case of severe hospitalization or incapacitation.',
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 25 * MS_PER_DAY,
    storage,
  });

  const item6 = await createEncryptedVaultItem({
    id: 'itm_lifetime_confession',
    userId,
    type: 'CONFESSION',
    title: 'The 2019 Geneva Architecture Whistleblower Confession',
    payload: {
      summary: 'A sealed lifetime statement configured for one-time public broadcast with burn-after-reading.',
      tags: ['Confession', 'Public Capsule', 'Burn After Read'],
      confessionTitle: 'What Truly Happened to the 2019 Civic Bridge Structural Audit',
      confessionBody: `For seven years I kept silent under a mutual non-disclosure agreement that expires upon my passing.\n\nIn November 2019, I anonymously delivered the unredacted load-bearing stress tables for the North Span retrofit to the municipal safety ombudsman. The official narrative credited an automated sensor review, which protected my junior engineers from retaliation while forcing the contractor to reinforce piers 4 through 7 before winter storms arrived.\n\nI leave this record not for credit, but so the archived engineering logs in Box 14 make sense to whoever inspects them next.`,
      publicBroadcastDefault: true,
      burnAfterReadDefault: true,
    },
    masterVaultKeyBytes,
    nowMs: nowMs - 20 * MS_PER_DAY,
    storage,
  });

  const vaultItems = [item1, item2, item3, item4, item5, item6];

  // Two realistic Release Policies
  const policy1: ReleasePolicyRecord = {
    id: 'pol_estate_legacy',
    userId,
    name: 'Estate, Property & Lifetime Legacy Policy',
    description:
      'Primary digital legacy switch covering property deeds, wills, treasury credentials, family instructions, and sealed public confession.',
    inactivityDays: 30,
    alertIntervalDays: 7,
    vetoWindowDays: 7,
    quorumType: 'PERCENTAGE',
    quorumPercent: 75, // ceil(0.75 * 4) = 3 of 4 nominees
    customThresholdCount: 3,
    requireProofDoc: true,
    assignedNomineeIds: ['nom_marcus', 'nom_priya', 'nom_david', 'nom_claire'],
    state: 'ACTIVE',
    stateChangedAt: nowMs - 18 * MS_PER_DAY,
    alertsSentCount: 0,
    createdAt: nowMs - 120 * MS_PER_DAY,
    updatedAt: nowMs - 18 * MS_PER_DAY,
  };

  const policy2: ReleasePolicyRecord = {
    id: 'pol_emergency_medical',
    userId,
    name: 'Emergency Hospital & Incapacitation Access',
    description:
      'Shorter-interval medical access policy requiring unanimous consent between Spouse and Sister.',
    inactivityDays: 14,
    alertIntervalDays: 3,
    vetoWindowDays: 3,
    quorumType: 'ALL',
    quorumPercent: 100, // 2 of 2 nominees
    customThresholdCount: 2,
    requireProofDoc: true,
    assignedNomineeIds: ['nom_marcus', 'nom_priya'],
    state: 'ACTIVE',
    stateChangedAt: nowMs - 18 * MS_PER_DAY,
    alertsSentCount: 0,
    createdAt: nowMs - 90 * MS_PER_DAY,
    updatedAt: nowMs - 18 * MS_PER_DAY,
  };

  // Notice: policy2 has inactivityDays = 14 and lastCheckInAt = 18 days ago -> let's make lastCheckInAt 10 days ago
  // so both policies start cleanly in ACTIVE state (4 days left on Emergency, 20 days left on Estate) until time-traveled!
  user.lastCheckInAt = nowMs - 10 * MS_PER_DAY;
  policy1.stateChangedAt = user.lastCheckInAt;
  policy2.stateChangedAt = user.lastCheckInAt;

  const policyRules: PolicyItemRule[] = [
    {
      id: 'rule_deed_specific',
      policyId: policy1.id,
      vaultItemId: item2.id,
      recipientMode: 'SPECIFIC_NOMINEES',
      targetNomineeIds: ['nom_marcus', 'nom_priya'],
      externalEmails: [],
      burnAfterRead: false,
      burnedAt: null,
    },
    {
      id: 'rule_wallet_specific',
      policyId: policy1.id,
      vaultItemId: item1.id,
      recipientMode: 'SPECIFIC_NOMINEES',
      targetNomineeIds: ['nom_marcus', 'nom_david'],
      externalEmails: [],
      burnAfterRead: false,
      burnedAt: null,
    },
    {
      id: 'rule_will_all',
      policyId: policy1.id,
      vaultItemId: item3.id,
      recipientMode: 'ALL_NOMINEES',
      targetNomineeIds: [],
      externalEmails: [],
      burnAfterRead: false,
      burnedAt: null,
    },
    {
      id: 'rule_funeral_external',
      policyId: policy1.id,
      vaultItemId: item4.id,
      recipientMode: 'EXTERNAL_RECIPIENTS',
      targetNomineeIds: [],
      externalEmails: ['family.circle@example.com', 'marin.fellowship@example.org'],
      burnAfterRead: false,
      burnedAt: null,
    },
    {
      id: 'rule_confession_public',
      policyId: policy1.id,
      vaultItemId: item6.id,
      recipientMode: 'PUBLIC_ONE_TIME_LINK',
      targetNomineeIds: [],
      externalEmails: [],
      publicRevealSlug: 'geneva-2019-audit-statement',
      burnAfterRead: true,
      burnedAt: null,
    },
    {
      id: 'rule_medical_all',
      policyId: policy2.id,
      vaultItemId: item5.id,
      recipientMode: 'ALL_NOMINEES',
      targetNomineeIds: [],
      externalEmails: [],
      burnAfterRead: false,
      burnedAt: null,
    },
  ];

  // Cryptographically split every linked item's DEK via Shamir Secret Sharing and RSA-OAEP wrap for each nominee
  const [shares1, shares2] = await Promise.all([
    distributePolicyKeyShares({
      policy: policy1,
      policyRules,
      vaultItems,
      nominees,
      masterVaultKeyBytes,
      nowMs,
    }),
    distributePolicyKeyShares({
      policy: policy2,
      policyRules,
      vaultItems,
      nominees,
      masterVaultKeyBytes,
      nowMs,
    }),
  ]);

  let auditLogs: AuditLogEntry[] = [];
  auditLogs = await appendAuditEntry(
    auditLogs,
    userId,
    user.fullName,
    'OWNER',
    'VAULT_INITIALIZED',
    'Master Vault created with PBKDF2-SHA256 (600,000 iterations) and AES-256-GCM item keys.',
    nowMs - 140 * MS_PER_DAY
  );
  auditLogs = await appendAuditEntry(
    auditLogs,
    userId,
    'Key Distribution Engine',
    'SYSTEM',
    'SHAMIR_SHARES_DISTRIBUTED',
    `Split ${vaultItems.length} item DEKs across ${shares1.length + shares2.length} RSA-OAEP encrypted nominee shares (3-of-4 Estate quorum; 2-of-2 Medical quorum).`,
    nowMs - 20 * MS_PER_DAY
  );
  auditLogs = await appendAuditEntry(
    auditLogs,
    userId,
    user.fullName,
    'OWNER',
    'OWNER_HEARTBEAT_CHECK_IN',
    'Authenticated owner heartbeat check-in verified; inactivity timers reset.',
    user.lastCheckInAt
  );

  const state: VaultDatabaseState = {
    version: 1,
    user,
    vaultItems,
    nominees,
    policies: [policy1, policy2],
    policyRules,
    nomineeKeyShares: [...shares1, ...shares2],
    claims: [],
    votes: [],
    auditLogs,
    notifications: [],
    simulatedClockOffsetDays: 0,
  };

  await storage.saveState(state);
  return { state, masterVaultKeyBytes };
}
