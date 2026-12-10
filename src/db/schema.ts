import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

/**
 * Users table keyed directly by Firebase Auth UID.
 * Stores only public profile metadata and zero-knowledge key derivation parameters
 * (PBKDF2 salt, auth hash, AES-GCM encrypted master vault key, RSA public key).
 * Plaintext master passphrases and plaintext vault contents NEVER reach the server.
 */
export const users = pgTable(
  'users',
  {
    uid: text('uid').primaryKey(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull().default(''),
    phone: text('phone').notNull().default(''),
    vaultInitialized: boolean('vault_initialized').notNull().default(false),
    vaultUserId: text('vault_user_id'),
    passwordAuthHash: text('password_auth_hash'),
    masterSaltB64: text('master_salt_b64'),
    pbkdf2Iterations: integer('pbkdf2_iterations').notNull().default(600000),
    encryptedMasterVaultKey: text('encrypted_master_vault_key'),
    masterKeyIvB64: text('master_key_iv_b64'),
    publicKeyB64: text('public_key_b64'),
    lastCheckInAt: bigint('last_check_in_at', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('ACTIVE'),
    simulatedClockOffsetDays: integer('simulated_clock_offset_days').notNull().default(0),
    vaultCreatedAt: bigint('vault_created_at', { mode: 'number' }).notNull().default(0),
    syncVersion: bigint('sync_version', { mode: 'number' }).notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_users_email').on(t.email),
    index('idx_users_inactivity_sweep').on(t.vaultInitialized, t.status, t.lastCheckInAt),
  ]
);

export const vaultItems = pgTable(
  'vault_items',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    type: text('type').notNull(),
    encryptedTitleB64: text('encrypted_title_b64').notNull(),
    titleIvB64: text('title_iv_b64').notNull(),
    titleAuthTagB64: text('title_auth_tag_b64').notNull(),
    encryptedPayloadB64: text('encrypted_payload_b64').notNull(),
    payloadIvB64: text('payload_iv_b64').notNull(),
    payloadAuthTagB64: text('payload_auth_tag_b64').notNull(),
    wrappedDekB64: text('wrapped_dek_b64').notNull(),
    wrappedDekIvB64: text('wrapped_dek_iv_b64').notNull(),
    fileMetaJson: jsonb('file_meta_json'),
    destroyedAfterRead: boolean('destroyed_after_read').notNull().default(false),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_vault_items_owner_created').on(t.ownerUid, t.createdAt),
    index('idx_vault_items_owner_type_created').on(t.ownerUid, t.type, t.createdAt),
    index('idx_vault_items_owner_updated').on(t.ownerUid, t.updatedAt),
  ]
);

export const encryptedBlobs = pgTable(
  'encrypted_blobs',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    blobId: text('blob_id').notNull(),
    ciphertextBin: bytea('ciphertext_bin'),
    ciphertextB64: text('ciphertext_b64'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.blobId] }),
    index('idx_encrypted_blobs_owner_created').on(t.ownerUid, t.createdAt),
  ]
);

export const nominees = pgTable(
  'nominees',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    relationship: text('relationship').notNull(),
    roleTag: text('role_tag').notNull(),
    publicKeyB64: text('public_key_b64'),
    publicKeyFingerprint: text('public_key_fingerprint'),
    encryptedPrivateKeyBackup: text('encrypted_private_key_backup'),
    privateKeyBackupIvB64: text('private_key_backup_iv_b64'),
    privateKeyBackupSaltB64: text('private_key_backup_salt_b64'),
    demoPassphraseHint: text('demo_passphrase_hint'),
    status: text('status').notNull(),
    lastVerifiedAt: bigint('last_verified_at', { mode: 'number' }),
    invitedAt: bigint('invited_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_nominees_owner_status').on(t.ownerUid, t.status),
    index('idx_nominees_owner_email').on(t.ownerUid, t.email),
    index('idx_nominees_email').on(t.email),
  ]
);

export const releasePolicies = pgTable(
  'release_policies',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    inactivityDays: integer('inactivity_days').notNull(),
    alertIntervalDays: integer('alert_interval_days').notNull(),
    vetoWindowDays: integer('veto_window_days').notNull(),
    quorumType: text('quorum_type').notNull(),
    quorumPercent: integer('quorum_percent').notNull(),
    customThresholdCount: integer('custom_threshold_count').notNull(),
    requireProofDoc: boolean('require_proof_doc').notNull().default(true),
    assignedNomineeIdsJson: jsonb('assigned_nominee_ids_json').notNull(),
    state: text('state').notNull(),
    stateChangedAt: bigint('state_changed_at', { mode: 'number' }).notNull(),
    alertsSentCount: integer('alerts_sent_count').notNull().default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_policies_owner_state').on(t.ownerUid, t.state, t.stateChangedAt),
    index('idx_policies_state_sweep').on(t.state, t.stateChangedAt),
  ]
);

export const policyItemRules = pgTable(
  'policy_item_rules',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    policyId: text('policy_id').notNull(),
    vaultItemId: text('vault_item_id').notNull(),
    recipientMode: text('recipient_mode').notNull(),
    targetNomineeIdsJson: jsonb('target_nominee_ids_json').notNull(),
    externalEmailsJson: jsonb('external_emails_json').notNull(),
    publicRevealSlug: text('public_reveal_slug'),
    burnAfterRead: boolean('burn_after_read').notNull().default(false),
    burnedAt: bigint('burned_at', { mode: 'number' }),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_policy_rules_policy').on(t.ownerUid, t.policyId),
    index('idx_policy_rules_item').on(t.ownerUid, t.vaultItemId),
    index('idx_policy_rules_public_slug').on(t.publicRevealSlug),
  ]
);

export const nomineeKeyShares = pgTable(
  'nominee_key_shares',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    policyId: text('policy_id').notNull(),
    vaultItemId: text('vault_item_id').notNull(),
    nomineeId: text('nominee_id').notNull(),
    shareIndex: integer('share_index').notNull(),
    totalShares: integer('total_shares').notNull(),
    thresholdK: integer('threshold_k').notNull(),
    encryptedShareHex: text('encrypted_share_hex').notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_key_shares_policy').on(t.ownerUid, t.policyId),
    index('idx_key_shares_item').on(t.ownerUid, t.vaultItemId),
    index('idx_key_shares_nominee').on(t.ownerUid, t.nomineeId),
  ]
);

export const claims = pgTable(
  'claims',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    policyId: text('policy_id').notNull(),
    initiatedByNomineeId: text('initiated_by_nominee_id').notNull(),
    proofFileName: text('proof_file_name').notNull(),
    proofMimeType: text('proof_mime_type').notNull(),
    proofDocHash: text('proof_doc_hash').notNull(),
    proofCategory: text('proof_category').notNull(),
    ocrExtractedMetaJson: jsonb('ocr_extracted_meta_json').notNull(),
    legalAttestationSigned: boolean('legal_attestation_signed').notNull().default(true),
    legalAttestationStatement: text('legal_attestation_statement').notNull(),
    status: text('status').notNull(),
    vetoEndsAt: bigint('veto_ends_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_claims_owner_created').on(t.ownerUid, t.createdAt),
    index('idx_claims_owner_policy_status').on(t.ownerUid, t.policyId, t.status),
    index('idx_claims_veto_sweep').on(t.status, t.vetoEndsAt),
  ]
);

export const nomineeVotes = pgTable(
  'nominee_votes',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    claimId: text('claim_id').notNull(),
    policyId: text('policy_id').notNull(),
    nomineeId: text('nominee_id').notNull(),
    decision: text('decision').notNull(),
    submittedSharesJson: jsonb('submitted_shares_json').notNull(),
    comment: text('comment').notNull().default(''),
    votedAt: bigint('voted_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_votes_claim').on(t.ownerUid, t.claimId),
    index('idx_votes_policy_nominee').on(t.ownerUid, t.policyId, t.nomineeId),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    actor: text('actor').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    details: text('details').notNull(),
    timestamp: bigint('timestamp', { mode: 'number' }).notNull(),
    integrityHash: text('integrity_hash').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_audit_owner_ts').on(t.ownerUid, t.timestamp),
    index('idx_audit_owner_action_ts').on(t.ownerUid, t.action, t.timestamp),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    policyId: text('policy_id'),
    recipientName: text('recipient_name').notNull(),
    recipientAddress: text('recipient_address').notNull(),
    channelsJson: jsonb('channels_json').notNull(),
    severity: text('severity').notNull(),
    alertStep: integer('alert_step'),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    sentAt: bigint('sent_at', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUid, t.id] }),
    index('idx_notifications_owner_sent').on(t.ownerUid, t.sentAt),
    index('idx_notifications_owner_policy_sent').on(t.ownerUid, t.policyId, t.sentAt),
  ]
);

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  vaultItems: many(vaultItems),
  encryptedBlobs: many(encryptedBlobs),
  nominees: many(nominees),
  releasePolicies: many(releasePolicies),
  policyItemRules: many(policyItemRules),
  nomineeKeyShares: many(nomineeKeyShares),
  claims: many(claims),
  nomineeVotes: many(nomineeVotes),
  auditLogs: many(auditLogs),
  notifications: many(notifications),
}));

export const vaultItemsRelations = relations(vaultItems, ({ one }) => ({
  owner: one(users, { fields: [vaultItems.ownerUid], references: [users.uid] }),
}));

export const nomineesRelations = relations(nominees, ({ one }) => ({
  owner: one(users, { fields: [nominees.ownerUid], references: [users.uid] }),
}));

export const releasePoliciesRelations = relations(releasePolicies, ({ one }) => ({
  owner: one(users, { fields: [releasePolicies.ownerUid], references: [users.uid] }),
}));
