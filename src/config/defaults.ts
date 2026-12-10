/**
 * Aeterna Vault — Industry-Standard Default Configuration
 *
 * Centralized non-secret defaults tuned for security (OWASP / zero-knowledge)
 * and 100,000+ (1 Lakh+) multi-tenant scalability. Every runtime setting below
 * can be overridden via environment variables in `.env` without changing code.
 */

export const POLICY_DEFAULTS = {
  inactivityDays: 30,
  alertIntervalDays: 7,
  vetoWindowDays: 7,
  quorumType: 'PERCENTAGE' as const,
  quorumPercent: 75,
  requireProofDoc: true,
} as const;

export const SECURITY_DEFAULTS = {
  /** OWASP PBKDF2-HMAC-SHA256 minimum recommendation (600,000 iterations) */
  masterPbkdf2Iterations: 600_000,
  nomineeBackupPbkdf2Iterations: 150_000,
  apiRateLimitPerMin: 180,
  apiRateLimitWindowMs: 60_000,
  maxEncryptedBlobBytes: 25 * 1024 * 1024, // 25 MB raw binary limit
  jsonCompressionThresholdBytes: 1024,
} as const;

export const DATABASE_POOL_DEFAULTS = {
  mysql: {
    poolLimit: 25, // Tuned for OCI HeatWave max_connections=200 (~6-7 app nodes + admin headroom)
    queueLimit: 200, // Bounded backpressure queue prevents OOM under traffic spikes
    maxIdle: 10,
    idleTimeoutMs: 60_000,
    connectTimeoutMs: 15_000,
    keepAliveInitialDelayMs: 10_000,
    sslMode: 'REQUIRED' as const,
  },
  postgresql: {
    poolMax: 25,
    idleTimeoutMs: 30_000,
    connectTimeoutMs: 15_000,
    statementTimeoutMs: 15_000,
  },
} as const;

export const PAGINATION_DEFAULTS = {
  defaultPageLimit: 100,
  maxPageLimit: 500,
  stateLogWindowLimit: 500,
  batchUpsertChunkSize: 200,
} as const;
