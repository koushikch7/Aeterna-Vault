export type VaultItemType = 'SECRET' | 'NOTE' | 'DOCUMENT' | 'CONFESSION';

export type NomineeStatus = 'PENDING_KEY' | 'VERIFIED' | 'UNREACHABLE';

export type QuorumType = 'ALL' | 'PERCENTAGE' | 'CUSTOM_COUNT';

export type PolicyState =
  | 'ACTIVE'
  | 'ALERT_1_SENT'
  | 'ALERT_2_SENT'
  | 'ALERT_3_SENT'
  | 'NOMINEE_TRIGGERED'
  | 'CLAIM_UNDER_REVIEW'
  | 'VETO_COOLING_WINDOW'
  | 'RELEASED'
  | 'FROZEN_VETOED';

export type RecipientMode =
  | 'SPECIFIC_NOMINEES'
  | 'ALL_NOMINEES'
  | 'EXTERNAL_RECIPIENTS'
  | 'PUBLIC_ONE_TIME_LINK';

export type ProofCategory =
  | 'DEATH_CERTIFICATE'
  | 'INCAPACITATION_CERTIFICATE'
  | 'LEGAL_ABSENCE_ORDER';

export type ClaimStatus =
  | 'PENDING_QUORUM'
  | 'VETO_COOLING'
  | 'RELEASED'
  | 'VETOED_REVOKED'
  | 'REJECTED';

export type VoteDecision = 'APPROVE' | 'REJECT';

export type NotificationChannel = 'EMAIL' | 'SMS' | 'WHATSAPP' | 'IN_APP';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  passwordAuthHash: string;
  masterSaltB64: string;
  pbkdf2Iterations: number;
  encryptedMasterVaultKey: string;
  masterKeyIvB64: string;
  publicKeyB64: string;
  lastCheckInAt: number;
  status: 'ACTIVE' | 'ESCALATING' | 'TRIGGERED';
  createdAt: number;
}

export interface SecretField {
  id: string;
  label: string;
  value: string;
  masked: boolean;
}

export interface VaultItemFileMeta {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blobId: string;
  fileIvB64: string;
  fileAuthTagB64: string;
  sha256Hex: string;
}

export interface VaultItemPayload {
  summary: string;
  tags: string[];
  // For SECRET
  secretFields?: SecretField[];
  secretNotes?: string;
  // For NOTE
  markdownBody?: string;
  // For DOCUMENT
  documentDescription?: string;
  // For CONFESSION
  confessionTitle?: string;
  confessionBody?: string;
  publicBroadcastDefault?: boolean;
  burnAfterReadDefault?: boolean;
}

export interface VaultItemRecord {
  id: string;
  userId: string;
  type: VaultItemType;
  encryptedTitleB64: string;
  titleIvB64: string;
  titleAuthTagB64: string;
  encryptedPayloadB64: string;
  payloadIvB64: string;
  payloadAuthTagB64: string;
  wrappedDekB64: string;
  wrappedDekIvB64: string;
  fileMeta?: VaultItemFileMeta;
  destroyedAfterRead?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DecryptedVaultItem {
  record: VaultItemRecord;
  title: string;
  payload: VaultItemPayload;
}

export interface NomineeRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  relationship: string;
  roleTag: string;
  publicKeyB64?: string;
  publicKeyFingerprint?: string;
  encryptedPrivateKeyBackup?: string;
  privateKeyBackupIvB64?: string;
  privateKeyBackupSaltB64?: string;
  /** Demo convenience hint only for pre-seeded demo nominees in Time-Machine */
  demoPassphraseHint?: string;
  status: NomineeStatus;
  lastVerifiedAt: number | null;
  invitedAt: number;
}

export interface NomineeRecoveryKeyfile {
  format: 'AETERNA_NOMINEE_KEYFILE_V1';
  nomineeId: string;
  nomineeName: string;
  nomineeEmail: string;
  publicKeyB64: string;
  publicKeyFingerprint: string;
  encryptedPrivateKeyBackup: string;
  privateKeyBackupIvB64: string;
  privateKeyBackupSaltB64: string;
  pbkdf2Iterations: number;
  exportedAt: string;
}

export interface PolicyItemRule {
  id: string;
  policyId: string;
  vaultItemId: string;
  recipientMode: RecipientMode;
  targetNomineeIds: string[];
  externalEmails: string[];
  publicRevealSlug?: string;
  burnAfterRead: boolean;
  burnedAt?: number | null;
}

export interface ReleasePolicyRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  inactivityDays: number;
  alertIntervalDays: number;
  vetoWindowDays: number;
  quorumType: QuorumType;
  quorumPercent: number;
  customThresholdCount: number;
  requireProofDoc: boolean;
  assignedNomineeIds: string[];
  state: PolicyState;
  stateChangedAt: number;
  alertsSentCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface NomineeKeyShare {
  id: string;
  policyId: string;
  vaultItemId: string;
  nomineeId: string;
  shareIndex: number;
  totalShares: number;
  thresholdK: number;
  /** RSA-OAEP encrypted Shamir share bytes encoded as hex */
  encryptedShareHex: string;
  createdAt: number;
}

export interface ProofExtractedMeta {
  documentType: string;
  issuingAuthority: string;
  referenceNumber: string;
  issuedDate: string;
  subjectName: string;
  fileSizeBytes: number;
}

export interface ClaimSubmission {
  id: string;
  policyId: string;
  initiatedByNomineeId: string;
  proofFileName: string;
  proofMimeType: string;
  proofDocHash: string;
  proofCategory: ProofCategory;
  ocrExtractedMeta: ProofExtractedMeta;
  legalAttestationSigned: boolean;
  legalAttestationStatement: string;
  status: ClaimStatus;
  vetoEndsAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface NomineeVote {
  id: string;
  claimId: string;
  policyId: string;
  nomineeId: string;
  decision: VoteDecision;
  /** Map of vaultItemId -> decrypted Shamir share hex released by nominee upon APPROVE */
  submittedDecryptedSharesByItem: Record<string, string>;
  comment: string;
  votedAt: number;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  actor: string;
  actorRole: 'OWNER' | 'NOMINEE' | 'SYSTEM' | 'PUBLIC_VIEWER';
  action: string;
  details: string;
  timestamp: number;
  integrityHash: string;
}

export interface NotificationMessage {
  id: string;
  policyId?: string;
  recipientName: string;
  recipientAddress: string;
  channels: NotificationChannel[];
  severity: 'INFO' | 'WARNING' | 'URGENT' | 'CRITICAL' | 'VETO';
  alertStep?: 1 | 2 | 3 | 4;
  subject: string;
  body: string;
  sentAt: number;
}

export interface VaultDatabaseState {
  version: number;
  user: UserProfile | null;
  vaultItems: VaultItemRecord[];
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  policyRules: PolicyItemRule[];
  nomineeKeyShares: NomineeKeyShare[];
  claims: ClaimSubmission[];
  votes: NomineeVote[];
  auditLogs: AuditLogEntry[];
  notifications: NotificationMessage[];
  simulatedClockOffsetDays: number;
}

export type ActivePersona =
  | { kind: 'OWNER' }
  | { kind: 'NOMINEE'; nomineeId: string }
  | { kind: 'PUBLIC_VIEWER'; slug?: string };

export type AppSection = 'vault' | 'nominees' | 'policies' | 'claims' | 'audit' | 'about';

export interface StorageAdapter {
  loadState(): Promise<VaultDatabaseState>;
  saveState(state: VaultDatabaseState): Promise<void>;
  saveEncryptedBlob(blobId: string, bytes: Uint8Array): Promise<void>;
  loadEncryptedBlob(blobId: string): Promise<Uint8Array | null>;
  deleteEncryptedBlob(blobId: string): Promise<void>;
  clearAll(): Promise<void>;
}
