import { PAGINATION_DEFAULTS, SECURITY_DEFAULTS } from '../config/defaults.ts';

/**
 * High-scale database utilities for Aeterna Vault (100,000+ user multi-tenant architecture).
 * Pure, deterministic helpers for batch chunking, pagination clamping, binary blob encoding,
 * and safe environment pool configuration.
 */

export const DEFAULT_PAGE_LIMIT = PAGINATION_DEFAULTS.defaultPageLimit;
export const MAX_PAGE_LIMIT = PAGINATION_DEFAULTS.maxPageLimit;
export const STATE_LOG_WINDOW_LIMIT = PAGINATION_DEFAULTS.stateLogWindowLimit;
export const BATCH_UPSERT_CHUNK_SIZE = PAGINATION_DEFAULTS.batchUpsertChunkSize;
export const MAX_ENCRYPTED_BLOB_BYTES = SECURITY_DEFAULTS.maxEncryptedBlobBytes;

export interface PaginationOptions {
  limit?: number;
  offset?: number;
}

export interface NormalizedPagination {
  limit: number;
  offset: number;
}

/**
 * Clamps incoming query string pagination parameters into safe bounded integers.
 */
export function parsePaginationParams(
  query: Record<string, unknown> | undefined,
  defaultLimit: number = DEFAULT_PAGE_LIMIT,
  maxLimit: number = MAX_PAGE_LIMIT
): NormalizedPagination {
  const rawLimit = query?.limit;
  const rawOffset = query?.offset;

  let limit = defaultLimit;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
    const parsed = Number(rawLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      limit = Math.min(Math.floor(parsed), maxLimit);
    }
  }

  let offset = 0;
  if (rawOffset !== undefined && rawOffset !== null && rawOffset !== '') {
    const parsed = Number(rawOffset);
    if (Number.isFinite(parsed) && parsed >= 0) {
      offset = Math.floor(parsed);
    }
  }

  return { limit, offset };
}

/**
 * Splits large arrays into fixed-size chunks so multi-row SQL upserts stay well below
 * MySQL `max_allowed_packet` and PostgreSQL's 65,535 bind-parameter limit.
 */
export function chunkArray<T>(items: readonly T[], chunkSize: number = BATCH_UPSERT_CHUNK_SIZE): T[][] {
  if (chunkSize <= 0 || !Number.isFinite(chunkSize)) {
    throw new Error('chunkSize must be a positive integer.');
  }
  const size = Math.floor(chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Builds parameterized SQL value tuple placeholders: e.g. buildPlaceholders(2, 3) => "(?, ?, ?), (?, ?, ?)"
 * Accepts strictly validated positive integer counts — never interpolates user data.
 */
export function buildValuePlaceholders(rowCount: number, colCount: number): string {
  if (!Number.isInteger(rowCount) || rowCount <= 0 || !Number.isInteger(colCount) || colCount <= 0) {
    throw new Error('rowCount and colCount must be positive integers.');
  }
  const singleRow = `(${Array.from({ length: colCount }, () => '?').join(', ')})`;
  return Array.from({ length: rowCount }, () => singleRow).join(', ');
}

/**
 * Builds an IN-list placeholder tuple: e.g. buildInPlaceholders(3) => "?, ?, ?"
 */
export function buildInPlaceholders(count: number): string {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('count must be a positive integer.');
  }
  return Array.from({ length: count }, () => '?').join(', ');
}

/**
 * Decodes Base64 ciphertext to compact raw binary Buffer (eliminates 33% Base64 storage bloat in SQL).
 */
export function decodeBase64ToBinary(base64: string): Buffer {
  return Buffer.from(base64, 'base64');
}

/**
 * Encodes a binary Buffer / Uint8Array back to standard Base64 for JSON API responses.
 */
export function encodeBinaryToBase64(bytes: Buffer | Uint8Array): string {
  return Buffer.isBuffer(bytes) ? bytes.toString('base64') : Buffer.from(bytes).toString('base64');
}

/**
 * Safely parses bounded positive integer configuration from environment variables.
 */
export function parsePositiveIntEnv(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}
