import fs from 'fs';
import { DATABASE_POOL_DEFAULTS } from '../config/defaults.ts';
import {
  BATCH_UPSERT_CHUNK_SIZE,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  STATE_LOG_WINDOW_LIMIT,
  buildInPlaceholders,
  buildValuePlaceholders,
  chunkArray,
  decodeBase64ToBinary,
  encodeBinaryToBase64,
  parsePositiveIntEnv,
  type PaginationOptions,
} from './scaleUtils.ts';
import type {
  AuditLogEntry,
  ClaimSubmission,
  NomineeKeyShare,
  NomineeRecord,
  NomineeVote,
  NotificationChannel,
  NotificationMessage,
  PolicyItemRule,
  ProofCategory,
  ProofExtractedMeta,
  QuorumType,
  RecipientMode,
  ReleasePolicyRecord,
  UserProfile,
  VaultDatabaseState,
  VaultItemFileMeta,
  VaultItemRecord,
  VaultItemType,
} from '../types/vault.ts';

interface MySqlConnectionLike {
  execute<T = unknown[]>(sql: string, params?: unknown[]): Promise<[T, unknown]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

interface MySqlPoolLike {
  execute<T = unknown[]>(sql: string, params?: unknown[]): Promise<[T, unknown]>;
  getConnection(): Promise<MySqlConnectionLike>;
  end(): Promise<void>;
}

interface MySqlModuleLike {
  createPool(config: Record<string, unknown>): MySqlPoolLike;
}

declare global {
  var _mysqlPool: MySqlPoolLike | undefined;
}

const USER_SELECT_COLS = `
  uid, email, full_name, phone, vault_initialized, vault_user_id,
  password_auth_hash, master_salt_b64, pbkdf2_iterations,
  encrypted_master_vault_key, master_key_iv_b64, public_key_b64,
  last_check_in_at, status, simulated_clock_offset_days, vault_created_at, sync_version
`;

const VAULT_ITEM_SELECT_COLS = `
  id, user_id, type,
  encrypted_title_b64, title_iv_b64, title_auth_tag_b64,
  encrypted_payload_b64, payload_iv_b64, payload_auth_tag_b64,
  wrapped_dek_b64, wrapped_dek_iv_b64, file_meta_json,
  destroyed_after_read, created_at, updated_at
`;

const NOMINEE_SELECT_COLS = `
  id, user_id, name, email, phone, relationship, role_tag,
  public_key_b64, public_key_fingerprint, encrypted_private_key_backup,
  private_key_backup_iv_b64, private_key_backup_salt_b64, demo_passphrase_hint,
  status, last_verified_at, invited_at
`;

const POLICY_SELECT_COLS = `
  id, user_id, name, description,
  inactivity_days, alert_interval_days, veto_window_days,
  quorum_type, quorum_percent, custom_threshold_count, require_proof_doc,
  assigned_nominee_ids_json, state, state_changed_at, alerts_sent_count,
  created_at, updated_at
`;

const POLICY_RULE_SELECT_COLS = `
  id, policy_id, vault_item_id, recipient_mode,
  target_nominee_ids_json, external_emails_json, public_reveal_slug,
  burn_after_read, burned_at
`;

const KEY_SHARE_SELECT_COLS = `
  id, policy_id, vault_item_id, nominee_id,
  share_index, total_shares, threshold_k, encrypted_share_hex, created_at
`;

const CLAIM_SELECT_COLS = `
  id, policy_id, initiated_by_nominee_id,
  proof_file_name, proof_mime_type, proof_doc_hash, proof_category,
  ocr_extracted_meta_json, legal_attestation_signed, legal_attestation_statement,
  status, veto_ends_at, created_at, updated_at
`;

const VOTE_SELECT_COLS = `
  id, claim_id, policy_id, nominee_id, decision,
  submitted_shares_json, comment, voted_at
`;

const AUDIT_SELECT_COLS = `
  id, user_id, actor, actor_role, action, details, timestamp, integrity_hash
`;

const NOTIFICATION_SELECT_COLS = `
  id, policy_id, recipient_name, recipient_address,
  channels_json, severity, alert_step, subject, body, sent_at
`;

const MUTABLE_PRUNE_TABLES = new Set([
  'vault_items',
  'nominees',
  'release_policies',
  'policy_item_rules',
  'nominee_key_shares',
  'claims',
  'nominee_votes',
]);

function emptyVaultState(): VaultDatabaseState {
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

function parseJsonColumn<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function clampPaginationClause(pagination?: PaginationOptions): string {
  if (!pagination) return '';
  const limit =
    typeof pagination.limit === 'number' && Number.isFinite(pagination.limit) && pagination.limit > 0
      ? Math.min(Math.floor(pagination.limit), MAX_PAGE_LIMIT)
      : DEFAULT_PAGE_LIMIT;
  const offset =
    typeof pagination.offset === 'number' &&
    Number.isFinite(pagination.offset) &&
    pagination.offset >= 0
      ? Math.floor(pagination.offset)
      : 0;
  return ` LIMIT ${limit} OFFSET ${offset}`;
}

function buildSslConfig(): Record<string, unknown> | undefined {
  const mode = (process.env.MYSQL_SSL_MODE || 'REQUIRED').toUpperCase();
  if (mode === 'DISABLED' || mode === 'OFF' || mode === 'FALSE') {
    return undefined;
  }
  const caPath = process.env.MYSQL_SSL_CA_PATH;
  if (caPath && fs.existsSync(caPath)) {
    return {
      ca: fs.readFileSync(caPath, 'utf8'),
      rejectUnauthorized: true,
    };
  }
  return {
    rejectUnauthorized: mode === 'VERIFY_CA' || mode === 'VERIFY_IDENTITY',
  };
}

async function getMySqlPool(): Promise<MySqlPoolLike> {
  if (!global._mysqlPool) {
    const driverName = ['mysql', '2', '/promise'].join('');
    let mysqlMod: MySqlModuleLike;
    try {
      mysqlMod = (await import(/* @vite-ignore */ driverName)) as MySqlModuleLike;
    } catch (error) {
      throw new Error(
        'MySQL driver is not installed. Run `npm run setup` (or install the MySQL client driver) before starting with DB_DIALECT=mysql.',
        { cause: error }
      );
    }

    const host = process.env.MYSQL_HOST || '127.0.0.1';
    const port = Number(process.env.MYSQL_PORT || '3306');
    const user = process.env.MYSQL_USER;
    const password = process.env.MYSQL_PASSWORD;
    const database = process.env.MYSQL_DATABASE;

    if (!user || !database) {
      throw new Error('MYSQL_USER and MYSQL_DATABASE must be configured when DB_DIALECT=mysql.');
    }

    const connectionLimit = parsePositiveIntEnv(
      process.env.MYSQL_POOL_LIMIT,
      DATABASE_POOL_DEFAULTS.mysql.poolLimit,
      2,
      200
    );
    const queueLimit = parsePositiveIntEnv(
      process.env.MYSQL_QUEUE_LIMIT,
      DATABASE_POOL_DEFAULTS.mysql.queueLimit,
      10,
      5000
    );
    const maxIdle = parsePositiveIntEnv(
      process.env.MYSQL_MAX_IDLE,
      Math.min(DATABASE_POOL_DEFAULTS.mysql.maxIdle, connectionLimit),
      1,
      connectionLimit
    );
    const idleTimeout = parsePositiveIntEnv(
      process.env.MYSQL_IDLE_TIMEOUT_MS,
      DATABASE_POOL_DEFAULTS.mysql.idleTimeoutMs,
      5_000,
      300_000
    );
    const connectTimeout = parsePositiveIntEnv(
      process.env.MYSQL_CONNECT_TIMEOUT_MS,
      DATABASE_POOL_DEFAULTS.mysql.connectTimeoutMs,
      1_000,
      60_000
    );

    global._mysqlPool = mysqlMod.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit,
      queueLimit,
      maxIdle,
      idleTimeout,
      connectTimeout,
      enableKeepAlive: true,
      keepAliveInitialDelay: DATABASE_POOL_DEFAULTS.mysql.keepAliveInitialDelayMs,
      multipleStatements: false,
      supportBigNumbers: true,
      bigNumberStrings: false,
      timezone: 'Z',
      charset: 'utf8mb4',
      ssl: buildSslConfig(),
    });
  }
  return global._mysqlPool;
}

export async function closePool(): Promise<void> {
  if (global._mysqlPool) {
    const active = global._mysqlPool;
    global._mysqlPool = undefined;
    await active.end();
  }
}

/**
 * Lightweight single-statement foreign-key parent guard without redundant SELECT or lock contention.
 */
async function ensureUserRowExists(
  pool: MySqlPoolLike,
  uid: string,
  authEmail: string
): Promise<void> {
  await pool.execute(
    `INSERT IGNORE INTO users (uid, email, full_name) VALUES (?, ?, '')`,
    [uid, authEmail]
  );
}

/**
 * Prunes only removed IDs from a tenant-scoped mutable table (avoids full DELETE + re-INSERT churn).
 */
async function pruneRemovedIds(
  conn: MySqlConnectionLike,
  table: string,
  uid: string,
  activeIds: string[]
): Promise<void> {
  if (!MUTABLE_PRUNE_TABLES.has(table)) {
    throw new Error(`Invalid table name for prune: ${table}`);
  }
  if (activeIds.length === 0) {
    await conn.execute(`DELETE FROM ${table} WHERE owner_uid = ?`, [uid]);
    return;
  }
  const placeholders = buildInPlaceholders(activeIds.length);
  await conn.execute(`DELETE FROM ${table} WHERE owner_uid = ? AND id NOT IN (${placeholders})`, [
    uid,
    ...activeIds,
  ]);
}

function mapVaultItemRow(r: Record<string, unknown>): VaultItemRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    type: String(r.type) as VaultItemType,
    encryptedTitleB64: String(r.encrypted_title_b64),
    titleIvB64: String(r.title_iv_b64),
    titleAuthTagB64: String(r.title_auth_tag_b64),
    encryptedPayloadB64: String(r.encrypted_payload_b64),
    payloadIvB64: String(r.payload_iv_b64),
    payloadAuthTagB64: String(r.payload_auth_tag_b64),
    wrappedDekB64: String(r.wrapped_dek_b64),
    wrappedDekIvB64: String(r.wrapped_dek_iv_b64),
    fileMeta: parseJsonColumn<VaultItemFileMeta | undefined>(r.file_meta_json, undefined),
    destroyedAfterRead: Boolean(r.destroyed_after_read),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapNomineeRow(r: Record<string, unknown>): NomineeRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    email: String(r.email),
    phone: String(r.phone),
    relationship: String(r.relationship),
    roleTag: String(r.role_tag),
    publicKeyB64: r.public_key_b64 ? String(r.public_key_b64) : undefined,
    publicKeyFingerprint: r.public_key_fingerprint ? String(r.public_key_fingerprint) : undefined,
    encryptedPrivateKeyBackup: r.encrypted_private_key_backup
      ? String(r.encrypted_private_key_backup)
      : undefined,
    privateKeyBackupIvB64: r.private_key_backup_iv_b64
      ? String(r.private_key_backup_iv_b64)
      : undefined,
    privateKeyBackupSaltB64: r.private_key_backup_salt_b64
      ? String(r.private_key_backup_salt_b64)
      : undefined,
    demoPassphraseHint: r.demo_passphrase_hint ? String(r.demo_passphrase_hint) : undefined,
    status: String(r.status) as NomineeRecord['status'],
    lastVerifiedAt: r.last_verified_at !== null ? Number(r.last_verified_at) : null,
    invitedAt: Number(r.invited_at),
  };
}

function mapPolicyRow(r: Record<string, unknown>): ReleasePolicyRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    description: String(r.description),
    inactivityDays: Number(r.inactivity_days),
    alertIntervalDays: Number(r.alert_interval_days),
    vetoWindowDays: Number(r.veto_window_days),
    quorumType: String(r.quorum_type) as QuorumType,
    quorumPercent: Number(r.quorum_percent),
    customThresholdCount: Number(r.custom_threshold_count),
    requireProofDoc: Boolean(r.require_proof_doc),
    assignedNomineeIds: parseJsonColumn<string[]>(r.assigned_nominee_ids_json, []),
    state: String(r.state) as ReleasePolicyRecord['state'],
    stateChangedAt: Number(r.state_changed_at),
    alertsSentCount: Number(r.alerts_sent_count),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function mapAuditRow(r: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    actor: String(r.actor),
    actorRole: String(r.actor_role) as AuditLogEntry['actorRole'],
    action: String(r.action),
    details: String(r.details),
    timestamp: Number(r.timestamp),
    integrityHash: String(r.integrity_hash),
  };
}

export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    const pool = await getMySqlPool();
    await pool.execute(
      `INSERT INTO users (uid, email, full_name)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE email = VALUES(email), updated_at = CURRENT_TIMESTAMP`,
      [uid, email, fullName ?? '']
    );
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ${USER_SELECT_COLS} FROM users WHERE uid = ? LIMIT 1`,
      [uid]
    );
    const r = rows[0];
    return {
      uid: String(r.uid),
      email: String(r.email),
      fullName: String(r.full_name ?? ''),
      phone: String(r.phone ?? ''),
      vaultInitialized: Boolean(r.vault_initialized),
      vaultUserId: r.vault_user_id ? String(r.vault_user_id) : null,
      passwordAuthHash: r.password_auth_hash ? String(r.password_auth_hash) : null,
      masterSaltB64: r.master_salt_b64 ? String(r.master_salt_b64) : null,
      pbkdf2Iterations: Number(r.pbkdf2_iterations ?? 600000),
      encryptedMasterVaultKey: r.encrypted_master_vault_key
        ? String(r.encrypted_master_vault_key)
        : null,
      masterKeyIvB64: r.master_key_iv_b64 ? String(r.master_key_iv_b64) : null,
      publicKeyB64: r.public_key_b64 ? String(r.public_key_b64) : null,
      lastCheckInAt: Number(r.last_check_in_at ?? 0),
      status: String(r.status ?? 'ACTIVE'),
      simulatedClockOffsetDays: Number(r.simulated_clock_offset_days ?? 0),
      vaultCreatedAt: Number(r.vault_created_at ?? 0),
      syncVersion: Number(r.sync_version ?? 1),
    };
  } catch (error) {
    console.error('MySQL error in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

export async function loadUserVaultState(
  uid: string,
  email: string,
  displayName?: string
): Promise<VaultDatabaseState> {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);
    if (
      !userRow.vaultInitialized ||
      !userRow.passwordAuthHash ||
      !userRow.masterSaltB64 ||
      !userRow.encryptedMasterVaultKey ||
      !userRow.masterKeyIvB64 ||
      !userRow.publicKeyB64
    ) {
      return emptyVaultState();
    }

    const pool = await getMySqlPool();
    const logLimit = STATE_LOG_WINDOW_LIMIT;

    const [
      [itemRows],
      [nomineeRows],
      [policyRows],
      [ruleRows],
      [shareRows],
      [claimRows],
      [voteRows],
      [auditRows],
      [notificationRows],
    ] = await Promise.all([
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${VAULT_ITEM_SELECT_COLS} FROM vault_items WHERE owner_uid = ? ORDER BY created_at DESC`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${NOMINEE_SELECT_COLS} FROM nominees WHERE owner_uid = ?`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${POLICY_SELECT_COLS} FROM release_policies WHERE owner_uid = ?`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${POLICY_RULE_SELECT_COLS} FROM policy_item_rules WHERE owner_uid = ?`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${KEY_SHARE_SELECT_COLS} FROM nominee_key_shares WHERE owner_uid = ?`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${CLAIM_SELECT_COLS} FROM claims WHERE owner_uid = ? ORDER BY created_at DESC`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${VOTE_SELECT_COLS} FROM nominee_votes WHERE owner_uid = ?`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${AUDIT_SELECT_COLS} FROM audit_logs WHERE owner_uid = ? ORDER BY timestamp DESC LIMIT ${logLimit}`,
        [uid]
      ),
      pool.execute<Array<Record<string, unknown>>>(
        `SELECT ${NOTIFICATION_SELECT_COLS} FROM notifications WHERE owner_uid = ? ORDER BY sent_at DESC LIMIT ${logLimit}`,
        [uid]
      ),
    ]);

    const userProfile: UserProfile = {
      id: userRow.vaultUserId ?? uid,
      fullName: userRow.fullName || displayName || email.split('@')[0],
      email: userRow.email,
      phone: userRow.phone || '+1 (555) 010-0000',
      passwordAuthHash: userRow.passwordAuthHash,
      masterSaltB64: userRow.masterSaltB64,
      pbkdf2Iterations: userRow.pbkdf2Iterations,
      encryptedMasterVaultKey: userRow.encryptedMasterVaultKey,
      masterKeyIvB64: userRow.masterKeyIvB64,
      publicKeyB64: userRow.publicKeyB64,
      lastCheckInAt: userRow.lastCheckInAt,
      status: (userRow.status as UserProfile['status']) ?? 'ACTIVE',
      createdAt: userRow.vaultCreatedAt,
    };

    return {
      version: 1,
      user: userProfile,
      vaultItems: itemRows.map(mapVaultItemRow),
      nominees: nomineeRows.map(mapNomineeRow),
      policies: policyRows.map(mapPolicyRow),
      policyRules: ruleRows.map((r) => ({
        id: String(r.id),
        policyId: String(r.policy_id),
        vaultItemId: String(r.vault_item_id),
        recipientMode: String(r.recipient_mode) as RecipientMode,
        targetNomineeIds: parseJsonColumn<string[]>(r.target_nominee_ids_json, []),
        externalEmails: parseJsonColumn<string[]>(r.external_emails_json, []),
        publicRevealSlug: r.public_reveal_slug ? String(r.public_reveal_slug) : undefined,
        burnAfterRead: Boolean(r.burn_after_read),
        burnedAt: r.burned_at !== null ? Number(r.burned_at) : null,
      })),
      nomineeKeyShares: shareRows.map((r) => ({
        id: String(r.id),
        policyId: String(r.policy_id),
        vaultItemId: String(r.vault_item_id),
        nomineeId: String(r.nominee_id),
        shareIndex: Number(r.share_index),
        totalShares: Number(r.total_shares),
        thresholdK: Number(r.threshold_k),
        encryptedShareHex: String(r.encrypted_share_hex),
        createdAt: Number(r.created_at),
      })),
      claims: claimRows.map((r) => ({
        id: String(r.id),
        policyId: String(r.policy_id),
        initiatedByNomineeId: String(r.initiated_by_nominee_id),
        proofFileName: String(r.proof_file_name),
        proofMimeType: String(r.proof_mime_type),
        proofDocHash: String(r.proof_doc_hash),
        proofCategory: String(r.proof_category) as ProofCategory,
        ocrExtractedMeta: parseJsonColumn<ProofExtractedMeta>(r.ocr_extracted_meta_json, {
          documentType: '',
          issuingAuthority: '',
          referenceNumber: '',
          issuedDate: '',
          subjectName: '',
          fileSizeBytes: 0,
        }),
        legalAttestationSigned: Boolean(r.legal_attestation_signed),
        legalAttestationStatement: String(r.legal_attestation_statement),
        status: String(r.status) as ClaimSubmission['status'],
        vetoEndsAt: r.veto_ends_at !== null ? Number(r.veto_ends_at) : null,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      })),
      votes: voteRows.map((r) => ({
        id: String(r.id),
        claimId: String(r.claim_id),
        policyId: String(r.policy_id),
        nomineeId: String(r.nominee_id),
        decision: String(r.decision) as NomineeVote['decision'],
        submittedDecryptedSharesByItem: parseJsonColumn<Record<string, string>>(
          r.submitted_shares_json,
          {}
        ),
        comment: String(r.comment ?? ''),
        votedAt: Number(r.voted_at),
      })),
      auditLogs: auditRows.map(mapAuditRow),
      notifications: notificationRows.map((r) => ({
        id: String(r.id),
        policyId: r.policy_id ? String(r.policy_id) : undefined,
        recipientName: String(r.recipient_name),
        recipientAddress: String(r.recipient_address),
        channels: parseJsonColumn<NotificationChannel[]>(r.channels_json, ['EMAIL']),
        severity: String(r.severity) as NotificationMessage['severity'],
        alertStep:
          r.alert_step !== null && r.alert_step !== undefined
            ? (Number(r.alert_step) as 1 | 2 | 3 | 4)
            : undefined,
        subject: String(r.subject),
        body: String(r.body),
        sentAt: Number(r.sent_at),
      })),
      simulatedClockOffsetDays: userRow.simulatedClockOffsetDays,
    };
  } catch (error) {
    console.error('MySQL error in loadUserVaultState:', error);
    throw new Error('Failed to load encrypted vault state.', { cause: error });
  }
}

/**
 * High-scale differential state synchronization:
 *  - Uses chunked multi-row parameterized upserts (`INSERT ... VALUES (...), (...) ON DUPLICATE KEY UPDATE`)
 *    collapsing hundreds of sequential round-trips into ~1 query per table (~50-100x faster over WAN).
 *  - Prunes ONLY deleted IDs (`DELETE ... WHERE owner_uid = ? AND id NOT IN (...)`) instead of
 *    wiping and rewriting every row, eliminating InnoDB B-tree page splits and undo/redo log churn.
 *  - Appends `audit_logs` and `notifications` via `INSERT IGNORE` so immutable historical logs
 *    beyond the 500-row UI working window are never lost or rewritten.
 */
export async function syncUserVaultState(
  uid: string,
  authEmail: string,
  state: VaultDatabaseState
): Promise<void> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const u = state.user;

    await conn.execute(
      `INSERT INTO users (
        uid, email, full_name, phone, vault_initialized, vault_user_id,
        password_auth_hash, master_salt_b64, pbkdf2_iterations,
        encrypted_master_vault_key, master_key_iv_b64, public_key_b64,
        last_check_in_at, status, simulated_clock_offset_days, vault_created_at, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        email = VALUES(email),
        full_name = VALUES(full_name),
        phone = VALUES(phone),
        vault_initialized = VALUES(vault_initialized),
        vault_user_id = VALUES(vault_user_id),
        password_auth_hash = VALUES(password_auth_hash),
        master_salt_b64 = VALUES(master_salt_b64),
        pbkdf2_iterations = VALUES(pbkdf2_iterations),
        encrypted_master_vault_key = VALUES(encrypted_master_vault_key),
        master_key_iv_b64 = VALUES(master_key_iv_b64),
        public_key_b64 = VALUES(public_key_b64),
        last_check_in_at = VALUES(last_check_in_at),
        status = VALUES(status),
        simulated_clock_offset_days = VALUES(simulated_clock_offset_days),
        vault_created_at = VALUES(vault_created_at),
        sync_version = sync_version + 1,
        updated_at = CURRENT_TIMESTAMP`,
      [
        uid,
        u?.email || authEmail,
        u?.fullName ?? '',
        u?.phone ?? '',
        u ? 1 : 0,
        u?.id ?? null,
        u?.passwordAuthHash ?? null,
        u?.masterSaltB64 ?? null,
        u?.pbkdf2Iterations ?? 600000,
        u?.encryptedMasterVaultKey ?? null,
        u?.masterKeyIvB64 ?? null,
        u?.publicKeyB64 ?? null,
        u?.lastCheckInAt ?? 0,
        u?.status ?? 'ACTIVE',
        state.simulatedClockOffsetDays ?? 0,
        u?.createdAt ?? 0,
      ]
    );

    // 1. vault_items (chunked multi-row upsert + targeted prune)
    for (const batch of chunkArray(state.vaultItems, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const item of batch) {
        params.push(
          uid,
          item.id,
          item.userId,
          item.type,
          item.encryptedTitleB64,
          item.titleIvB64,
          item.titleAuthTagB64,
          item.encryptedPayloadB64,
          item.payloadIvB64,
          item.payloadAuthTagB64,
          item.wrappedDekB64,
          item.wrappedDekIvB64,
          item.fileMeta ? JSON.stringify(item.fileMeta) : null,
          item.destroyedAfterRead ? 1 : 0,
          item.createdAt,
          item.updatedAt
        );
      }
      await conn.execute(
        `INSERT INTO vault_items (
          owner_uid, id, user_id, type,
          encrypted_title_b64, title_iv_b64, title_auth_tag_b64,
          encrypted_payload_b64, payload_iv_b64, payload_auth_tag_b64,
          wrapped_dek_b64, wrapped_dek_iv_b64, file_meta_json,
          destroyed_after_read, created_at, updated_at
        ) VALUES ${buildValuePlaceholders(batch.length, 16)}
        ON DUPLICATE KEY UPDATE
          type = VALUES(type),
          encrypted_title_b64 = VALUES(encrypted_title_b64),
          title_iv_b64 = VALUES(title_iv_b64),
          title_auth_tag_b64 = VALUES(title_auth_tag_b64),
          encrypted_payload_b64 = VALUES(encrypted_payload_b64),
          payload_iv_b64 = VALUES(payload_iv_b64),
          payload_auth_tag_b64 = VALUES(payload_auth_tag_b64),
          wrapped_dek_b64 = VALUES(wrapped_dek_b64),
          wrapped_dek_iv_b64 = VALUES(wrapped_dek_iv_b64),
          file_meta_json = VALUES(file_meta_json),
          destroyed_after_read = VALUES(destroyed_after_read),
          updated_at = VALUES(updated_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'vault_items',
      uid,
      state.vaultItems.map((i) => i.id)
    );

    // 2. nominees (chunked multi-row upsert + targeted prune)
    for (const batch of chunkArray(state.nominees, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const n of batch) {
        params.push(
          uid,
          n.id,
          n.userId,
          n.name,
          n.email,
          n.phone,
          n.relationship,
          n.roleTag,
          n.publicKeyB64 ?? null,
          n.publicKeyFingerprint ?? null,
          n.encryptedPrivateKeyBackup ?? null,
          n.privateKeyBackupIvB64 ?? null,
          n.privateKeyBackupSaltB64 ?? null,
          n.demoPassphraseHint ?? null,
          n.status,
          n.lastVerifiedAt,
          n.invitedAt
        );
      }
      await conn.execute(
        `INSERT INTO nominees (
          owner_uid, id, user_id, name, email, phone, relationship, role_tag,
          public_key_b64, public_key_fingerprint, encrypted_private_key_backup,
          private_key_backup_iv_b64, private_key_backup_salt_b64, demo_passphrase_hint,
          status, last_verified_at, invited_at
        ) VALUES ${buildValuePlaceholders(batch.length, 17)}
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          email = VALUES(email),
          phone = VALUES(phone),
          relationship = VALUES(relationship),
          role_tag = VALUES(role_tag),
          public_key_b64 = VALUES(public_key_b64),
          public_key_fingerprint = VALUES(public_key_fingerprint),
          encrypted_private_key_backup = VALUES(encrypted_private_key_backup),
          private_key_backup_iv_b64 = VALUES(private_key_backup_iv_b64),
          private_key_backup_salt_b64 = VALUES(private_key_backup_salt_b64),
          demo_passphrase_hint = VALUES(demo_passphrase_hint),
          status = VALUES(status),
          last_verified_at = VALUES(last_verified_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'nominees',
      uid,
      state.nominees.map((n) => n.id)
    );

    // 3. release_policies
    for (const batch of chunkArray(state.policies, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const p of batch) {
        params.push(
          uid,
          p.id,
          p.userId,
          p.name,
          p.description,
          p.inactivityDays,
          p.alertIntervalDays,
          p.vetoWindowDays,
          p.quorumType,
          p.quorumPercent,
          p.customThresholdCount,
          p.requireProofDoc ? 1 : 0,
          JSON.stringify(p.assignedNomineeIds),
          p.state,
          p.stateChangedAt,
          p.alertsSentCount,
          p.createdAt,
          p.updatedAt
        );
      }
      await conn.execute(
        `INSERT INTO release_policies (
          owner_uid, id, user_id, name, description,
          inactivity_days, alert_interval_days, veto_window_days,
          quorum_type, quorum_percent, custom_threshold_count, require_proof_doc,
          assigned_nominee_ids_json, state, state_changed_at, alerts_sent_count,
          created_at, updated_at
        ) VALUES ${buildValuePlaceholders(batch.length, 18)}
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          description = VALUES(description),
          inactivity_days = VALUES(inactivity_days),
          alert_interval_days = VALUES(alert_interval_days),
          veto_window_days = VALUES(veto_window_days),
          quorum_type = VALUES(quorum_type),
          quorum_percent = VALUES(quorum_percent),
          custom_threshold_count = VALUES(custom_threshold_count),
          require_proof_doc = VALUES(require_proof_doc),
          assigned_nominee_ids_json = VALUES(assigned_nominee_ids_json),
          state = VALUES(state),
          state_changed_at = VALUES(state_changed_at),
          alerts_sent_count = VALUES(alerts_sent_count),
          updated_at = VALUES(updated_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'release_policies',
      uid,
      state.policies.map((p) => p.id)
    );

    // 4. policy_item_rules
    for (const batch of chunkArray(state.policyRules, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const r of batch) {
        params.push(
          uid,
          r.id,
          r.policyId,
          r.vaultItemId,
          r.recipientMode,
          JSON.stringify(r.targetNomineeIds),
          JSON.stringify(r.externalEmails),
          r.publicRevealSlug ?? null,
          r.burnAfterRead ? 1 : 0,
          r.burnedAt ?? null
        );
      }
      await conn.execute(
        `INSERT INTO policy_item_rules (
          owner_uid, id, policy_id, vault_item_id, recipient_mode,
          target_nominee_ids_json, external_emails_json, public_reveal_slug,
          burn_after_read, burned_at
        ) VALUES ${buildValuePlaceholders(batch.length, 10)}
        ON DUPLICATE KEY UPDATE
          policy_id = VALUES(policy_id),
          vault_item_id = VALUES(vault_item_id),
          recipient_mode = VALUES(recipient_mode),
          target_nominee_ids_json = VALUES(target_nominee_ids_json),
          external_emails_json = VALUES(external_emails_json),
          public_reveal_slug = VALUES(public_reveal_slug),
          burn_after_read = VALUES(burn_after_read),
          burned_at = VALUES(burned_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'policy_item_rules',
      uid,
      state.policyRules.map((r) => r.id)
    );

    // 5. nominee_key_shares
    for (const batch of chunkArray(state.nomineeKeyShares, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const s of batch) {
        params.push(
          uid,
          s.id,
          s.policyId,
          s.vaultItemId,
          s.nomineeId,
          s.shareIndex,
          s.totalShares,
          s.thresholdK,
          s.encryptedShareHex,
          s.createdAt
        );
      }
      await conn.execute(
        `INSERT INTO nominee_key_shares (
          owner_uid, id, policy_id, vault_item_id, nominee_id,
          share_index, total_shares, threshold_k, encrypted_share_hex, created_at
        ) VALUES ${buildValuePlaceholders(batch.length, 10)}
        ON DUPLICATE KEY UPDATE
          share_index = VALUES(share_index),
          total_shares = VALUES(total_shares),
          threshold_k = VALUES(threshold_k),
          encrypted_share_hex = VALUES(encrypted_share_hex)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'nominee_key_shares',
      uid,
      state.nomineeKeyShares.map((s) => s.id)
    );

    // 6. claims
    for (const batch of chunkArray(state.claims, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const c of batch) {
        params.push(
          uid,
          c.id,
          c.policyId,
          c.initiatedByNomineeId,
          c.proofFileName,
          c.proofMimeType,
          c.proofDocHash,
          c.proofCategory,
          JSON.stringify(c.ocrExtractedMeta),
          c.legalAttestationSigned ? 1 : 0,
          c.legalAttestationStatement,
          c.status,
          c.vetoEndsAt,
          c.createdAt,
          c.updatedAt
        );
      }
      await conn.execute(
        `INSERT INTO claims (
          owner_uid, id, policy_id, initiated_by_nominee_id,
          proof_file_name, proof_mime_type, proof_doc_hash, proof_category,
          ocr_extracted_meta_json, legal_attestation_signed, legal_attestation_statement,
          status, veto_ends_at, created_at, updated_at
        ) VALUES ${buildValuePlaceholders(batch.length, 15)}
        ON DUPLICATE KEY UPDATE
          status = VALUES(status),
          veto_ends_at = VALUES(veto_ends_at),
          updated_at = VALUES(updated_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'claims',
      uid,
      state.claims.map((c) => c.id)
    );

    // 7. nominee_votes
    for (const batch of chunkArray(state.votes, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const v of batch) {
        params.push(
          uid,
          v.id,
          v.claimId,
          v.policyId,
          v.nomineeId,
          v.decision,
          JSON.stringify(v.submittedDecryptedSharesByItem),
          v.comment,
          v.votedAt
        );
      }
      await conn.execute(
        `INSERT INTO nominee_votes (
          owner_uid, id, claim_id, policy_id, nominee_id, decision,
          submitted_shares_json, comment, voted_at
        ) VALUES ${buildValuePlaceholders(batch.length, 9)}
        ON DUPLICATE KEY UPDATE
          decision = VALUES(decision),
          submitted_shares_json = VALUES(submitted_shares_json),
          comment = VALUES(comment),
          voted_at = VALUES(voted_at)`,
        params
      );
    }
    await pruneRemovedIds(
      conn,
      'nominee_votes',
      uid,
      state.votes.map((v) => v.id)
    );

    // 8. audit_logs (append-only immutable hash-chained ledger: INSERT IGNORE preserves full history)
    for (const batch of chunkArray(state.auditLogs, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const a of batch) {
        params.push(
          uid,
          a.id,
          a.userId,
          a.actor,
          a.actorRole,
          a.action,
          a.details,
          a.timestamp,
          a.integrityHash
        );
      }
      await conn.execute(
        `INSERT IGNORE INTO audit_logs (
          owner_uid, id, user_id, actor, actor_role, action, details, timestamp, integrity_hash
        ) VALUES ${buildValuePlaceholders(batch.length, 9)}`,
        params
      );
    }

    // 9. notifications (append-only dispatch history: INSERT IGNORE avoids row rewrite churn)
    for (const batch of chunkArray(state.notifications, BATCH_UPSERT_CHUNK_SIZE)) {
      const params: unknown[] = [];
      for (const n of batch) {
        params.push(
          uid,
          n.id,
          n.policyId ?? null,
          n.recipientName,
          n.recipientAddress,
          JSON.stringify(n.channels),
          n.severity,
          n.alertStep ?? null,
          n.subject,
          n.body,
          n.sentAt
        );
      }
      await conn.execute(
        `INSERT IGNORE INTO notifications (
          owner_uid, id, policy_id, recipient_name, recipient_address,
          channels_json, severity, alert_step, subject, body, sent_at
        ) VALUES ${buildValuePlaceholders(batch.length, 11)}`,
        params
      );
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in syncUserVaultState:', error);
    throw new Error('Failed to persist encrypted vault state.', { cause: error });
  } finally {
    conn.release();
  }
}

/**
 * Ultra-fast atomic owner heartbeat check-in (~2-statement transaction instead of full vault sync).
 */
export async function recordQuickCheckIn(
  uid: string,
  authEmail: string,
  checkInAtMs: number,
  auditEntry?: AuditLogEntry
): Promise<{ lastCheckInAt: number; syncVersion: number }> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `INSERT INTO users (uid, email, last_check_in_at, status, sync_version)
       VALUES (?, ?, ?, 'ACTIVE', 1)
       ON DUPLICATE KEY UPDATE
         last_check_in_at = VALUES(last_check_in_at),
         status = 'ACTIVE',
         sync_version = sync_version + 1,
         updated_at = CURRENT_TIMESTAMP`,
      [uid, authEmail, checkInAtMs]
    );

    if (auditEntry) {
      await conn.execute(
        `INSERT IGNORE INTO audit_logs (
          owner_uid, id, user_id, actor, actor_role, action, details, timestamp, integrity_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uid,
          auditEntry.id,
          auditEntry.userId || uid,
          auditEntry.actor,
          auditEntry.actorRole,
          auditEntry.action,
          auditEntry.details,
          auditEntry.timestamp,
          auditEntry.integrityHash,
        ]
      );
    }

    const [rows] = await conn.execute<Array<Record<string, unknown>>>(
      `SELECT last_check_in_at, sync_version FROM users WHERE uid = ? LIMIT 1`,
      [uid]
    );
    await conn.commit();
    return {
      lastCheckInAt: Number(rows[0]?.last_check_in_at ?? checkInAtMs),
      syncVersion: Number(rows[0]?.sync_version ?? 1),
    };
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in recordQuickCheckIn:', error);
    throw new Error('Failed to record heartbeat check-in.', { cause: error });
  } finally {
    conn.release();
  }
}

export async function clearUserVault(uid: string): Promise<void> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const tables = [
      'vault_items',
      'encrypted_blobs',
      'nominees',
      'release_policies',
      'policy_item_rules',
      'nominee_key_shares',
      'claims',
      'nominee_votes',
      'audit_logs',
      'notifications',
    ];
    for (const table of tables) {
      await conn.execute(`DELETE FROM ${table} WHERE owner_uid = ?`, [uid]);
    }
    await conn.execute(
      `UPDATE users SET
        vault_initialized = 0,
        vault_user_id = NULL,
        password_auth_hash = NULL,
        master_salt_b64 = NULL,
        encrypted_master_vault_key = NULL,
        master_key_iv_b64 = NULL,
        public_key_b64 = NULL,
        last_check_in_at = 0,
        status = 'ACTIVE',
        simulated_clock_offset_days = 0,
        vault_created_at = 0,
        sync_version = sync_version + 1,
        updated_at = CURRENT_TIMESTAMP
      WHERE uid = ?`,
      [uid]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in clearUserVault:', error);
    throw new Error('Failed to clear vault data.', { cause: error });
  } finally {
    conn.release();
  }
}

/**
 * Stores encrypted document blobs in compact raw binary `LONGBLOB` (`ciphertext_bin`),
 * eliminating the 33% Base64 storage & InnoDB Buffer Pool overhead while remaining 100% API-compatible.
 */
export async function putEncryptedBlob(
  uid: string,
  authEmail: string,
  blobId: string,
  ciphertextB64: string,
  sizeBytes: number
): Promise<void> {
  try {
    const pool = await getMySqlPool();
    await ensureUserRowExists(pool, uid, authEmail);
    const binaryPayload = decodeBase64ToBinary(ciphertextB64);
    const actualSize = sizeBytes > 0 ? sizeBytes : binaryPayload.byteLength;
    await pool.execute(
      `INSERT INTO encrypted_blobs (owner_uid, blob_id, ciphertext_bin, ciphertext_b64, size_bytes)
       VALUES (?, ?, ?, NULL, ?)
       ON DUPLICATE KEY UPDATE
         ciphertext_bin = VALUES(ciphertext_bin),
         ciphertext_b64 = NULL,
         size_bytes = VALUES(size_bytes)`,
      [uid, blobId, binaryPayload, actualSize]
    );
  } catch (error) {
    console.error('MySQL error in putEncryptedBlob:', error);
    throw new Error('Failed to store encrypted document blob.', { cause: error });
  }
}

export async function getEncryptedBlob(
  uid: string,
  blobId: string
): Promise<{ ciphertextB64: string; sizeBytes: number } | null> {
  try {
    const pool = await getMySqlPool();
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ciphertext_bin, ciphertext_b64, size_bytes
       FROM encrypted_blobs
       WHERE owner_uid = ? AND blob_id = ?
       LIMIT 1`,
      [uid, blobId]
    );
    if (rows.length === 0) return null;
    const row = rows[0];
    let ciphertextB64 = '';
    if (row.ciphertext_bin instanceof Uint8Array || Buffer.isBuffer(row.ciphertext_bin)) {
      ciphertextB64 = encodeBinaryToBase64(row.ciphertext_bin);
    } else if (typeof row.ciphertext_b64 === 'string') {
      ciphertextB64 = row.ciphertext_b64;
    }
    return {
      ciphertextB64,
      sizeBytes: Number(row.size_bytes),
    };
  } catch (error) {
    console.error('MySQL error in getEncryptedBlob:', error);
    throw new Error('Failed to load encrypted document blob.', { cause: error });
  }
}

export async function deleteEncryptedBlobRecord(uid: string, blobId: string): Promise<void> {
  try {
    const pool = await getMySqlPool();
    await pool.execute(`DELETE FROM encrypted_blobs WHERE owner_uid = ? AND blob_id = ?`, [
      uid,
      blobId,
    ]);
  } catch (error) {
    console.error('MySQL error in deleteEncryptedBlobRecord:', error);
    throw new Error('Failed to delete encrypted document blob.', { cause: error });
  }
}

export async function listVaultItems(
  uid: string,
  pagination?: PaginationOptions
): Promise<VaultItemRecord[]> {
  try {
    const pool = await getMySqlPool();
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ${VAULT_ITEM_SELECT_COLS} FROM vault_items WHERE owner_uid = ? ORDER BY created_at DESC${clampPaginationClause(pagination)}`,
      [uid]
    );
    return rows.map(mapVaultItemRow);
  } catch (error) {
    console.error('MySQL error in listVaultItems:', error);
    throw new Error('Failed to fetch vault items.', { cause: error });
  }
}

export async function upsertVaultItem(
  uid: string,
  authEmail: string,
  item: VaultItemRecord
): Promise<VaultItemRecord> {
  try {
    const pool = await getMySqlPool();
    await ensureUserRowExists(pool, uid, authEmail);
    await pool.execute(
      `INSERT INTO vault_items (
        owner_uid, id, user_id, type,
        encrypted_title_b64, title_iv_b64, title_auth_tag_b64,
        encrypted_payload_b64, payload_iv_b64, payload_auth_tag_b64,
        wrapped_dek_b64, wrapped_dek_iv_b64, file_meta_json,
        destroyed_after_read, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        type = VALUES(type),
        encrypted_title_b64 = VALUES(encrypted_title_b64),
        title_iv_b64 = VALUES(title_iv_b64),
        title_auth_tag_b64 = VALUES(title_auth_tag_b64),
        encrypted_payload_b64 = VALUES(encrypted_payload_b64),
        payload_iv_b64 = VALUES(payload_iv_b64),
        payload_auth_tag_b64 = VALUES(payload_auth_tag_b64),
        wrapped_dek_b64 = VALUES(wrapped_dek_b64),
        wrapped_dek_iv_b64 = VALUES(wrapped_dek_iv_b64),
        file_meta_json = VALUES(file_meta_json),
        destroyed_after_read = VALUES(destroyed_after_read),
        updated_at = VALUES(updated_at)`,
      [
        uid,
        item.id,
        item.userId || uid,
        item.type,
        item.encryptedTitleB64,
        item.titleIvB64,
        item.titleAuthTagB64,
        item.encryptedPayloadB64,
        item.payloadIvB64,
        item.payloadAuthTagB64,
        item.wrappedDekB64,
        item.wrappedDekIvB64,
        item.fileMeta ? JSON.stringify(item.fileMeta) : null,
        item.destroyedAfterRead ? 1 : 0,
        item.createdAt,
        item.updatedAt,
      ]
    );
    return item;
  } catch (error) {
    console.error('MySQL error in upsertVaultItem:', error);
    throw new Error('Failed to save encrypted vault item.', { cause: error });
  }
}

export async function deleteVaultItem(uid: string, itemId: string): Promise<void> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM vault_items WHERE owner_uid = ? AND id = ?`, [uid, itemId]);
    await conn.execute(`DELETE FROM policy_item_rules WHERE owner_uid = ? AND vault_item_id = ?`, [
      uid,
      itemId,
    ]);
    await conn.execute(`DELETE FROM nominee_key_shares WHERE owner_uid = ? AND vault_item_id = ?`, [
      uid,
      itemId,
    ]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in deleteVaultItem:', error);
    throw new Error('Failed to delete vault item.', { cause: error });
  } finally {
    conn.release();
  }
}

export async function listNominees(
  uid: string,
  pagination?: PaginationOptions
): Promise<NomineeRecord[]> {
  try {
    const pool = await getMySqlPool();
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ${NOMINEE_SELECT_COLS} FROM nominees WHERE owner_uid = ? ORDER BY invited_at DESC${clampPaginationClause(pagination)}`,
      [uid]
    );
    return rows.map(mapNomineeRow);
  } catch (error) {
    console.error('MySQL error in listNominees:', error);
    throw new Error('Failed to fetch nominees.', { cause: error });
  }
}

export async function upsertNominee(
  uid: string,
  authEmail: string,
  nom: NomineeRecord
): Promise<NomineeRecord> {
  try {
    const pool = await getMySqlPool();
    await ensureUserRowExists(pool, uid, authEmail);
    await pool.execute(
      `INSERT INTO nominees (
        owner_uid, id, user_id, name, email, phone, relationship, role_tag,
        public_key_b64, public_key_fingerprint, encrypted_private_key_backup,
        private_key_backup_iv_b64, private_key_backup_salt_b64, demo_passphrase_hint,
        status, last_verified_at, invited_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        email = VALUES(email),
        phone = VALUES(phone),
        relationship = VALUES(relationship),
        role_tag = VALUES(role_tag),
        public_key_b64 = VALUES(public_key_b64),
        public_key_fingerprint = VALUES(public_key_fingerprint),
        encrypted_private_key_backup = VALUES(encrypted_private_key_backup),
        private_key_backup_iv_b64 = VALUES(private_key_backup_iv_b64),
        private_key_backup_salt_b64 = VALUES(private_key_backup_salt_b64),
        status = VALUES(status),
        last_verified_at = VALUES(last_verified_at)`,
      [
        uid,
        nom.id,
        nom.userId || uid,
        nom.name,
        nom.email,
        nom.phone,
        nom.relationship,
        nom.roleTag,
        nom.publicKeyB64 ?? null,
        nom.publicKeyFingerprint ?? null,
        nom.encryptedPrivateKeyBackup ?? null,
        nom.privateKeyBackupIvB64 ?? null,
        nom.privateKeyBackupSaltB64 ?? null,
        nom.demoPassphraseHint ?? null,
        nom.status,
        nom.lastVerifiedAt,
        nom.invitedAt,
      ]
    );
    return nom;
  } catch (error) {
    console.error('MySQL error in upsertNominee:', error);
    throw new Error('Failed to save nominee.', { cause: error });
  }
}

export async function deleteNominee(uid: string, nomineeId: string): Promise<void> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM nominees WHERE owner_uid = ? AND id = ?`, [uid, nomineeId]);
    await conn.execute(`DELETE FROM nominee_key_shares WHERE owner_uid = ? AND nominee_id = ?`, [
      uid,
      nomineeId,
    ]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in deleteNominee:', error);
    throw new Error('Failed to delete nominee.', { cause: error });
  } finally {
    conn.release();
  }
}

export async function listPolicies(
  uid: string,
  pagination?: PaginationOptions
): Promise<ReleasePolicyRecord[]> {
  try {
    const pool = await getMySqlPool();
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ${POLICY_SELECT_COLS} FROM release_policies WHERE owner_uid = ? ORDER BY created_at DESC${clampPaginationClause(pagination)}`,
      [uid]
    );
    return rows.map(mapPolicyRow);
  } catch (error) {
    console.error('MySQL error in listPolicies:', error);
    throw new Error('Failed to fetch release policies.', { cause: error });
  }
}

export async function upsertPolicy(
  uid: string,
  authEmail: string,
  policy: ReleasePolicyRecord
): Promise<ReleasePolicyRecord> {
  try {
    const pool = await getMySqlPool();
    await ensureUserRowExists(pool, uid, authEmail);
    await pool.execute(
      `INSERT INTO release_policies (
        owner_uid, id, user_id, name, description,
        inactivity_days, alert_interval_days, veto_window_days,
        quorum_type, quorum_percent, custom_threshold_count, require_proof_doc,
        assigned_nominee_ids_json, state, state_changed_at, alerts_sent_count,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        description = VALUES(description),
        inactivity_days = VALUES(inactivity_days),
        alert_interval_days = VALUES(alert_interval_days),
        veto_window_days = VALUES(veto_window_days),
        quorum_type = VALUES(quorum_type),
        quorum_percent = VALUES(quorum_percent),
        custom_threshold_count = VALUES(custom_threshold_count),
        require_proof_doc = VALUES(require_proof_doc),
        assigned_nominee_ids_json = VALUES(assigned_nominee_ids_json),
        state = VALUES(state),
        state_changed_at = VALUES(state_changed_at),
        alerts_sent_count = VALUES(alerts_sent_count),
        updated_at = VALUES(updated_at)`,
      [
        uid,
        policy.id,
        policy.userId || uid,
        policy.name,
        policy.description,
        policy.inactivityDays,
        policy.alertIntervalDays,
        policy.vetoWindowDays,
        policy.quorumType,
        policy.quorumPercent,
        policy.customThresholdCount,
        policy.requireProofDoc ? 1 : 0,
        JSON.stringify(policy.assignedNomineeIds),
        policy.state,
        policy.stateChangedAt,
        policy.alertsSentCount,
        policy.createdAt,
        policy.updatedAt,
      ]
    );
    return policy;
  } catch (error) {
    console.error('MySQL error in upsertPolicy:', error);
    throw new Error('Failed to save release policy.', { cause: error });
  }
}

export async function deletePolicy(uid: string, policyId: string): Promise<void> {
  const pool = await getMySqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM release_policies WHERE owner_uid = ? AND id = ?`, [
      uid,
      policyId,
    ]);
    await conn.execute(`DELETE FROM policy_item_rules WHERE owner_uid = ? AND policy_id = ?`, [
      uid,
      policyId,
    ]);
    await conn.execute(`DELETE FROM nominee_key_shares WHERE owner_uid = ? AND policy_id = ?`, [
      uid,
      policyId,
    ]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    console.error('MySQL error in deletePolicy:', error);
    throw new Error('Failed to delete release policy.', { cause: error });
  } finally {
    conn.release();
  }
}

export async function listAuditLogs(
  uid: string,
  pagination?: PaginationOptions
): Promise<AuditLogEntry[]> {
  try {
    const pool = await getMySqlPool();
    const [rows] = await pool.execute<Array<Record<string, unknown>>>(
      `SELECT ${AUDIT_SELECT_COLS} FROM audit_logs WHERE owner_uid = ? ORDER BY timestamp DESC${clampPaginationClause(pagination ?? { limit: STATE_LOG_WINDOW_LIMIT, offset: 0 })}`,
      [uid]
    );
    return rows.map(mapAuditRow);
  } catch (error) {
    console.error('MySQL error in listAuditLogs:', error);
    throw new Error('Failed to fetch audit logs.', { cause: error });
  }
}
