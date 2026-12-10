import * as pgStore from './vaultStore.ts';
import * as mysqlStore from './mysqlStore.ts';
import type { PaginationOptions } from './scaleUtils.ts';
import type {
  AuditLogEntry,
  NomineeRecord,
  ReleasePolicyRecord,
  VaultDatabaseState,
  VaultItemRecord,
} from '../types/vault.ts';

export type DatabaseDialect = 'postgresql' | 'mysql';

export interface QuickCheckInResult {
  lastCheckInAt: number;
  syncVersion: number;
}

export interface VaultDataStore {
  getOrCreateUser(
    uid: string,
    email: string,
    fullName?: string
  ): Promise<{ uid: string; email: string; fullName: string; vaultInitialized: boolean }>;
  loadUserVaultState(
    uid: string,
    email: string,
    displayName?: string
  ): Promise<VaultDatabaseState>;
  syncUserVaultState(uid: string, authEmail: string, state: VaultDatabaseState): Promise<void>;
  recordQuickCheckIn(
    uid: string,
    authEmail: string,
    checkInAtMs: number,
    auditEntry?: AuditLogEntry
  ): Promise<QuickCheckInResult>;
  clearUserVault(uid: string): Promise<void>;
  putEncryptedBlob(
    uid: string,
    authEmail: string,
    blobId: string,
    ciphertextB64: string,
    sizeBytes: number
  ): Promise<void>;
  getEncryptedBlob(
    uid: string,
    blobId: string
  ): Promise<{ ciphertextB64: string; sizeBytes: number } | null>;
  deleteEncryptedBlobRecord(uid: string, blobId: string): Promise<void>;
  listVaultItems(uid: string, pagination?: PaginationOptions): Promise<VaultItemRecord[]>;
  upsertVaultItem(
    uid: string,
    authEmail: string,
    item: VaultItemRecord
  ): Promise<VaultItemRecord>;
  deleteVaultItem(uid: string, itemId: string): Promise<void>;
  listNominees(uid: string, pagination?: PaginationOptions): Promise<NomineeRecord[]>;
  upsertNominee(uid: string, authEmail: string, nom: NomineeRecord): Promise<NomineeRecord>;
  deleteNominee(uid: string, nomineeId: string): Promise<void>;
  listPolicies(uid: string, pagination?: PaginationOptions): Promise<ReleasePolicyRecord[]>;
  upsertPolicy(
    uid: string,
    authEmail: string,
    policy: ReleasePolicyRecord
  ): Promise<ReleasePolicyRecord>;
  deletePolicy(uid: string, policyId: string): Promise<void>;
  listAuditLogs(uid: string, pagination?: PaginationOptions): Promise<AuditLogEntry[]>;
  closePool(): Promise<void>;
}

/**
 * Resolves the active SQL dialect from environment configuration.
 * Defaults to PostgreSQL (Cloud SQL / self-hosted PostgreSQL) unless explicitly set to MySQL.
 */
export function resolveDatabaseDialect(
  env: Record<string, string | undefined> = process.env
): DatabaseDialect {
  const raw = (env.DB_DIALECT || '').trim().toLowerCase();
  if (raw === 'mysql' || raw === 'heatwave' || raw === 'oracle-heatwave') {
    return 'mysql';
  }
  return 'postgresql';
}

export function getVaultDataStore(
  env: Record<string, string | undefined> = process.env
): VaultDataStore {
  const dialect = resolveDatabaseDialect(env);
  return dialect === 'mysql' ? mysqlStore : pgStore;
}
