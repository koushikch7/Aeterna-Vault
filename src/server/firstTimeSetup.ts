import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DATABASE_POOL_DEFAULTS,
  SECURITY_DEFAULTS,
} from '../config/defaults.ts';

export const SETUP_LOCK_FILENAME = '.aeterna-setup.lock';
export const SETUP_TOKEN_TTL_MS = 30 * 60 * 1000; // 30-minute one-time window
export const SETUP_MAX_FAILED_ATTEMPTS = 5; // Hard lockout after 5 bad token attempts

export type SetupDialect = 'mysql' | 'postgresql';
export type MySqlSslMode = 'REQUIRED' | 'VERIFY_CA' | 'VERIFY_IDENTITY' | 'PREFERRED' | 'DISABLED';

export interface ValidatedSetupConfig {
  dialect: SetupDialect;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  adminUser: string;
  adminPassword: string;
  sslMode: MySqlSslMode;
  sslCaPath: string;
  poolLimit: number;
  apiRateLimitPerMin: number;
  serverPort: number;
  appUrl: string;
  applySchema: boolean;
}

export interface SetupValidationResult {
  valid: boolean;
  error?: string;
  config?: ValidatedSetupConfig;
}

/**
 * Minimal status response:
 * - When `initialized: true`, ONLY `{ initialized: true }` is returned (zero server fingerprinting).
 * - When `initialized: false`, includes non-secret runtime readiness for the one-time setup wizard.
 */
export type SetupStatusResponse =
  | { initialized: true }
  | {
      initialized: false;
      requiresToken: boolean;
      nodeVersion: string;
      nodeOk: boolean;
      firebaseConfigured: boolean;
      tokenExpired: boolean;
      tokenLockedOut: boolean;
    };

export interface ConnectionTestResult {
  ok: boolean;
  dialect: SetupDialect;
  engineVersion: string;
  tlsCipher: string;
  existingTableCount: number;
}

export interface BootstrapSessionState {
  token: string | null;
  createdAtMs: number;
  failedAttempts: number;
  lockedOut: boolean;
}

const SAFE_DB_NAME_RE = /^[a-zA-Z0-9_$-]{1,64}$/;
const SAFE_HOST_RE = /^[a-zA-Z0-9._:/-]{1,253}$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const ALLOWED_SSL_MODES: ReadonlySet<MySqlSslMode> = new Set([
  'REQUIRED',
  'VERIFY_CA',
  'VERIFY_IDENTITY',
  'PREFERRED',
  'DISABLED',
]);
const ALLOWED_CA_EXTENSIONS = new Set(['.pem', '.crt', '.cer']);

// Cloud instance metadata endpoints blocked to prevent SSRF during first-time DB handshake
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'fd00:ec2::254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '100.100.100.200',
]);

export function getSetupLockPath(rootDir: string): string {
  return path.join(rootDir, SETUP_LOCK_FILENAME);
}

export function readSetupLock(
  rootDir: string
): { lockedAt?: string; dialect?: SetupDialect; setupSource?: string } | null {
  const lockPath = getSetupLockPath(rootDir);
  if (!fs.existsSync(lockPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return {
        lockedAt: typeof parsed.lockedAt === 'string' ? parsed.lockedAt : undefined,
        dialect:
          parsed.dialect === 'mysql' || parsed.dialect === 'postgresql'
            ? parsed.dialect
            : undefined,
        setupSource: typeof parsed.setupSource === 'string' ? parsed.setupSource : undefined,
      };
    }
    return {};
  } catch {
    return {};
  }
}

export function writeSetupLock(
  rootDir: string,
  meta: { dialect: SetupDialect; setupSource: 'web-wizard' | 'cli-setup' | 'auto-seal' }
): void {
  const lockPath = getSetupLockPath(rootDir);
  const lockedAt = new Date().toISOString();
  const lockIntegrity = crypto
    .createHash('sha256')
    .update(`aeterna-setup-lock:${meta.dialect}:${meta.setupSource}:${lockedAt}`)
    .digest('hex');

  const payload = JSON.stringify(
    {
      locked: true,
      oneTimeOnly: true,
      lockedAt,
      dialect: meta.dialect,
      setupSource: meta.setupSource,
      integrityHash: lockIntegrity,
    },
    null,
    2
  );
  fs.writeFileSync(lockPath, `${payload}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(lockPath, 0o600);
  } catch {
    // Non-POSIX filesystems may ignore chmod
  }
}

export function hasConfiguredDatabaseEnv(env: Record<string, string | undefined>): boolean {
  const dialect = (env.DB_DIALECT || '').trim().toLowerCase();
  if (dialect === 'mysql' || dialect === 'heatwave' || dialect === 'oracle-heatwave') {
    return Boolean(env.MYSQL_HOST?.trim() && env.MYSQL_DATABASE?.trim());
  }
  if (env.SQL_HOST?.trim() && env.SQL_DB_NAME?.trim()) {
    return true;
  }
  if (env.MYSQL_HOST?.trim() && env.MYSQL_DATABASE?.trim()) {
    return true;
  }
  return false;
}

/**
 * First-time setup is permanently locked once EITHER:
 * 1. `.aeterna-setup.lock` exists on disk, OR
 * 2. A database connection is already configured in environment / `.env`.
 */
export function isSetupLocked(rootDir: string, env: Record<string, string | undefined>): boolean {
  if (fs.existsSync(getSetupLockPath(rootDir))) {
    return true;
  }
  return hasConfiguredDatabaseEnv(env);
}

/**
 * Automatically seals an already-configured deployment on boot by creating `.aeterna-setup.lock`
 * (mode 0600, zero secrets) so even accidental `.env` removal cannot re-expose the web installer.
 */
export function ensureAutoSealLock(
  rootDir: string,
  env: Record<string, string | undefined>
): boolean {
  if (fs.existsSync(getSetupLockPath(rootDir))) {
    return true;
  }
  if (!hasConfiguredDatabaseEnv(env)) {
    return false;
  }
  const rawDialect = (env.DB_DIALECT || '').trim().toLowerCase();
  const dialect: SetupDialect =
    rawDialect === 'mysql' || rawDialect === 'heatwave' || rawDialect === 'oracle-heatwave'
      ? 'mysql'
      : env.MYSQL_HOST?.trim() && !env.SQL_HOST?.trim()
      ? 'mysql'
      : 'postgresql';
  writeSetupLock(rootDir, { dialect, setupSource: 'auto-seal' });
  return true;
}

export function generateBootstrapToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function createBootstrapSession(locked: boolean, nowMs = Date.now()): BootstrapSessionState {
  if (locked) {
    return {
      token: null,
      createdAtMs: nowMs,
      failedAttempts: 0,
      lockedOut: false,
    };
  }
  return {
    token: generateBootstrapToken(),
    createdAtMs: nowMs,
    failedAttempts: 0,
    lockedOut: false,
  };
}

export function isBootstrapTokenExpired(
  session: BootstrapSessionState,
  nowMs = Date.now()
): boolean {
  if (!session.token) return false;
  return nowMs - session.createdAtMs > SETUP_TOKEN_TTL_MS;
}

export function verifyBootstrapToken(provided: unknown, expected: string | null): boolean {
  if (!expected || typeof provided !== 'string' || !provided.trim()) {
    return false;
  }
  const digestA = crypto.createHash('sha256').update(provided.trim()).digest();
  const digestB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Verifies the one-time setup token with TTL enforcement and a hard 5-failure global lockout.
 * Once 5 invalid attempts occur, the token is immediately destroyed in RAM until server restart.
 */
export function authorizeBootstrapRequest(
  session: BootstrapSessionState,
  providedToken: unknown,
  nowMs = Date.now()
): { ok: true } | { ok: false; status: number; error: string } {
  if (session.lockedOut || !session.token) {
    return {
      ok: false,
      status: 423,
      error: 'Setup token is disabled due to too many failed attempts. Restart the server to issue a new token.',
    };
  }

  if (isBootstrapTokenExpired(session, nowMs)) {
    session.token = null;
    return {
      ok: false,
      status: 401,
      error: 'One-time setup token expired after 30 minutes. Restart the server to generate a fresh token.',
    };
  }

  if (!verifyBootstrapToken(providedToken, session.token)) {
    session.failedAttempts += 1;
    if (session.failedAttempts >= SETUP_MAX_FAILED_ATTEMPTS) {
      session.token = null;
      session.lockedOut = true;
      return {
        ok: false,
        status: 423,
        error: 'Too many invalid setup token attempts. Web setup has been disabled until server restart.',
      };
    }
    const remaining = SETUP_MAX_FAILED_ATTEMPTS - session.failedAttempts;
    return {
      ok: false,
      status: 401,
      error: `Invalid one-time setup token (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`,
    };
  }

  // Reset failed counter on valid operator token
  session.failedAttempts = 0;
  return { ok: true };
}

/**
 * Validates same-origin CSRF protection for mutating setup endpoints.
 */
export function validateSameOriginRequest(
  originHeader: string | undefined,
  hostHeader: string | undefined
): boolean {
  if (!originHeader) {
    // Non-browser CLI / curl calls with explicit X-Setup-Token have no Origin header
    return true;
  }
  if (!hostHeader) {
    return false;
  }
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === hostHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

export function getSetupEnvironmentStatus(
  rootDir: string,
  env: Record<string, string | undefined>,
  session: BootstrapSessionState,
  nowMs = Date.now()
): SetupStatusResponse {
  if (isSetupLocked(rootDir, env)) {
    // Zero reconnaissance / fingerprinting once initialized
    return { initialized: true };
  }

  const [majorStr, minorStr] = process.versions.node.split('.');
  const major = Number(majorStr);
  const minor = Number(minorStr);
  const nodeOk = major > 20 || (major === 20 && minor >= 19);

  let firebaseConfigured = false;
  const fbPath = path.join(rootDir, 'firebase-applet-config.json');
  if (fs.existsSync(fbPath)) {
    try {
      const fb = JSON.parse(fs.readFileSync(fbPath, 'utf8'));
      firebaseConfigured = Boolean(fb && typeof fb.projectId === 'string' && fb.projectId.trim());
    } catch {
      firebaseConfigured = false;
    }
  }

  return {
    initialized: false,
    requiresToken: true,
    nodeVersion: process.version,
    nodeOk,
    firebaseConfigured,
    tokenExpired: isBootstrapTokenExpired(session, nowMs),
    tokenLockedOut: session.lockedOut,
  };
}

export function isBlockedMetadataHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_METADATA_HOSTS.has(normalized)) {
    return true;
  }
  // Block link-local IPv4 range 169.254.0.0/16 used by cloud IMDS services
  if (normalized.startsWith('169.254.')) {
    return true;
  }
  return false;
}

export function validateSetupPayload(body: unknown): SetupValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Setup payload must be a JSON object.' };
  }

  const input = body as Record<string, unknown>;
  const rawDialect = String(input.dialect ?? '').trim().toLowerCase();
  if (rawDialect !== 'mysql' && rawDialect !== 'postgresql') {
    return { valid: false, error: 'Database engine must be either "mysql" or "postgresql".' };
  }
  const dialect: SetupDialect = rawDialect;

  const host = String(input.host ?? '').trim();
  if (!host || CONTROL_CHAR_RE.test(host) || !SAFE_HOST_RE.test(host)) {
    return { valid: false, error: 'Provide a valid database hostname, IP address, or Unix socket path.' };
  }
  if (isBlockedMetadataHost(host)) {
    return { valid: false, error: 'Cloud instance metadata endpoints are blocked for security.' };
  }

  const defaultPort = dialect === 'mysql' ? 3306 : 5432;
  const rawPort = input.port === undefined || input.port === '' ? defaultPort : Number(input.port);
  if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
    return { valid: false, error: 'Database port must be a valid TCP port between 1 and 65535.' };
  }

  const database = String(input.database ?? '').trim();
  if (!SAFE_DB_NAME_RE.test(database)) {
    return {
      valid: false,
      error: 'Database name must be 1-64 characters using letters, numbers, underscores, hyphens, or $.',
    };
  }

  const user = String(input.user ?? '').trim();
  if (!user || user.length > 128 || CONTROL_CHAR_RE.test(user)) {
    return { valid: false, error: 'Provide a valid database username.' };
  }

  const password = typeof input.password === 'string' ? input.password : '';
  if (!password || password.length > 512 || CONTROL_CHAR_RE.test(password)) {
    return { valid: false, error: 'Database password is required and cannot contain line breaks.' };
  }

  const adminUser = String(input.adminUser ?? user).trim() || user;
  if (adminUser.length > 128 || CONTROL_CHAR_RE.test(adminUser)) {
    return { valid: false, error: 'Admin username is invalid.' };
  }
  const adminPassword =
    typeof input.adminPassword === 'string' && input.adminPassword.length > 0
      ? input.adminPassword
      : password;
  if (adminPassword.length > 512 || CONTROL_CHAR_RE.test(adminPassword)) {
    return { valid: false, error: 'Admin password cannot contain line breaks.' };
  }

  const rawSslMode = String(input.sslMode ?? 'REQUIRED').trim().toUpperCase() as MySqlSslMode;
  if (!ALLOWED_SSL_MODES.has(rawSslMode)) {
    return {
      valid: false,
      error: 'SSL mode must be REQUIRED, VERIFY_CA, VERIFY_IDENTITY, PREFERRED, or DISABLED.',
    };
  }

  const sslCaPath = String(input.sslCaPath ?? '').trim();
  if (sslCaPath) {
    if (CONTROL_CHAR_RE.test(sslCaPath) || sslCaPath.length > 512 || sslCaPath.includes('..')) {
      return { valid: false, error: 'CA certificate path is invalid.' };
    }
    const ext = path.extname(sslCaPath).toLowerCase();
    if (!ALLOWED_CA_EXTENSIONS.has(ext)) {
      return { valid: false, error: 'CA certificate file must use a .pem, .crt, or .cer extension.' };
    }
    if (!fs.existsSync(sslCaPath)) {
      return { valid: false, error: 'Specified CA certificate file was not found on the server.' };
    }
  }

  const rawPoolLimit =
    input.poolLimit === undefined || input.poolLimit === ''
      ? dialect === 'mysql'
        ? DATABASE_POOL_DEFAULTS.mysql.poolLimit
        : DATABASE_POOL_DEFAULTS.postgresql.poolMax
      : Number(input.poolLimit);
  if (!Number.isInteger(rawPoolLimit) || rawPoolLimit < 5 || rawPoolLimit > 200) {
    return { valid: false, error: 'Connection pool limit must be between 5 and 200.' };
  }

  const rawRateLimit =
    input.apiRateLimitPerMin === undefined || input.apiRateLimitPerMin === ''
      ? SECURITY_DEFAULTS.apiRateLimitPerMin
      : Number(input.apiRateLimitPerMin);
  if (!Number.isInteger(rawRateLimit) || rawRateLimit < 20 || rawRateLimit > 5000) {
    return { valid: false, error: 'API rate limit must be between 20 and 5000 requests/minute.' };
  }

  const rawServerPort =
    input.serverPort === undefined || input.serverPort === '' ? 3000 : Number(input.serverPort);
  if (!Number.isInteger(rawServerPort) || rawServerPort < 1 || rawServerPort > 65535) {
    return { valid: false, error: 'Server port must be between 1 and 65535.' };
  }

  const rawAppUrl = String(input.appUrl ?? `http://localhost:${rawServerPort}`).trim();
  let appUrl = `http://localhost:${rawServerPort}`;
  if (rawAppUrl) {
    try {
      const parsedUrl = new URL(rawAppUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return { valid: false, error: 'Application URL must start with http:// or https://.' };
      }
      appUrl = parsedUrl.origin;
    } catch {
      return { valid: false, error: 'Application URL must be a valid http:// or https:// URL.' };
    }
  }

  const applySchema = input.applySchema === undefined ? true : Boolean(input.applySchema);

  return {
    valid: true,
    config: {
      dialect,
      host,
      port: rawPort,
      database,
      user,
      password,
      adminUser,
      adminPassword,
      sslMode: rawSslMode,
      sslCaPath,
      poolLimit: rawPoolLimit,
      apiRateLimitPerMin: rawRateLimit,
      serverPort: rawServerPort,
      appUrl,
      applySchema,
    },
  };
}

function escapeEnvValue(val: string | number): string {
  const safe = String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${safe}"`;
}

export function buildSetupEnvContent(config: ValidatedSetupConfig): string {
  const lines: string[] = [
    '# Generated by Aeterna Vault First-Time Interactive Setup Wizard',
    `PORT=${escapeEnvValue(config.serverPort)}`,
    `APP_URL=${escapeEnvValue(config.appUrl)}`,
    `API_RATE_LIMIT_PER_MIN=${escapeEnvValue(config.apiRateLimitPerMin)}`,
    `DB_DIALECT=${escapeEnvValue(config.dialect)}`,
    '',
  ];

  if (config.dialect === 'mysql') {
    lines.push(
      '# MySQL 8.0+ / Oracle HeatWave MySQL Connection',
      `MYSQL_HOST=${escapeEnvValue(config.host)}`,
      `MYSQL_PORT=${escapeEnvValue(config.port)}`,
      `MYSQL_DATABASE=${escapeEnvValue(config.database)}`,
      `MYSQL_USER=${escapeEnvValue(config.user)}`,
      `MYSQL_PASSWORD=${escapeEnvValue(config.password)}`,
      `MYSQL_SSL_MODE=${escapeEnvValue(config.sslMode)}`,
      `MYSQL_SSL_CA_PATH=${escapeEnvValue(config.sslCaPath)}`,
      '',
      '# Production 100K+ Scale Connection Pool Defaults',
      `MYSQL_POOL_LIMIT=${escapeEnvValue(config.poolLimit)}`,
      `MYSQL_QUEUE_LIMIT=${escapeEnvValue(DATABASE_POOL_DEFAULTS.mysql.queueLimit)}`,
      `MYSQL_MAX_IDLE=${escapeEnvValue(DATABASE_POOL_DEFAULTS.mysql.maxIdle)}`,
      `MYSQL_IDLE_TIMEOUT_MS=${escapeEnvValue(DATABASE_POOL_DEFAULTS.mysql.idleTimeoutMs)}`,
      `MYSQL_CONNECT_TIMEOUT_MS=${escapeEnvValue(DATABASE_POOL_DEFAULTS.mysql.connectTimeoutMs)}`,
      ''
    );
  } else {
    lines.push(
      '# PostgreSQL / Google Cloud SQL Connection',
      `SQL_HOST=${escapeEnvValue(config.host)}`,
      `SQL_DB_NAME=${escapeEnvValue(config.database)}`,
      `SQL_USER=${escapeEnvValue(config.user)}`,
      `SQL_PASSWORD=${escapeEnvValue(config.password)}`,
      `SQL_ADMIN_USER=${escapeEnvValue(config.adminUser)}`,
      `SQL_ADMIN_PASSWORD=${escapeEnvValue(config.adminPassword)}`,
      '',
      '# Production 100K+ Scale Connection Pool Defaults',
      `PG_POOL_MAX=${escapeEnvValue(config.poolLimit)}`,
      `PG_IDLE_TIMEOUT_MS=${escapeEnvValue(DATABASE_POOL_DEFAULTS.postgresql.idleTimeoutMs)}`,
      `PG_CONNECT_TIMEOUT_MS=${escapeEnvValue(DATABASE_POOL_DEFAULTS.postgresql.connectTimeoutMs)}`,
      `PG_STATEMENT_TIMEOUT_MS=${escapeEnvValue(DATABASE_POOL_DEFAULTS.postgresql.statementTimeoutMs)}`,
      ''
    );
  }

  return lines.join('\n');
}

function buildMySqlSslOption(config: ValidatedSetupConfig): Record<string, unknown> | undefined {
  if (config.sslMode === 'DISABLED') return undefined;
  const ssl: Record<string, unknown> = {
    rejectUnauthorized: config.sslMode === 'VERIFY_CA' || config.sslMode === 'VERIFY_IDENTITY',
  };
  if (config.sslCaPath) {
    ssl.ca = fs.readFileSync(config.sslCaPath, 'utf8');
  }
  return ssl;
}

export async function testDatabaseConnection(config: ValidatedSetupConfig): Promise<ConnectionTestResult> {
  if (config.dialect === 'mysql') {
    const mysql = await import('mysql2/promise');
    const conn = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      ssl: buildMySqlSslOption(config),
      multipleStatements: false,
      connectTimeout: 10_000,
    });

    try {
      const [verRows] = await conn.query('SELECT VERSION() AS version');
      const [sslRows] = await conn.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
      const [tableRows] = await conn.query(
        'SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = ?',
        [config.database]
      );
      const version = String((verRows as Array<{ version?: string }>)[0]?.version ?? 'MySQL 8+');
      const tlsCipher = String((sslRows as Array<{ Value?: string }>)[0]?.Value || 'None');
      const existingTableCount = Number((tableRows as Array<{ cnt?: number }>)[0]?.cnt ?? 0);

      return {
        ok: true,
        dialect: 'mysql',
        engineVersion: version,
        tlsCipher,
        existingTableCount,
      };
    } finally {
      await conn.end();
    }
  }

  const pg = await import('pg');
  const client = new pg.Client({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 10_000,
  });

  await client.connect();
  try {
    const verRes = await client.query('SELECT version() AS version');
    const tblRes = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'"
    );
    const fullVer = String(verRes.rows[0]?.version ?? 'PostgreSQL');
    return {
      ok: true,
      dialect: 'postgresql',
      engineVersion: fullVer.split(',')[0],
      tlsCipher: 'PostgreSQL Transport',
      existingTableCount: Number(tblRes.rows[0]?.cnt ?? 0),
    };
  } finally {
    await client.end();
  }
}

export function sanitizeSetupError(error: unknown, fallback: string): string {
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
  if (code === 'ER_ACCESS_DENIED_ERROR' || code === '28P01') {
    return 'Authentication failed. Check your database username and password.';
  }
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') {
    return `Unable to reach database endpoint (${code}). Check host, port, and firewall/VCN rules.`;
  }
  if (code === 'HANDSHAKE_NO_SSL_SUPPORT' || code === 'ER_SECURE_TRANSPORT_REQUIRED') {
    return 'Database requires TLS encryption. Set SSL mode to REQUIRED or VERIFY_CA.';
  }
  return fallback;
}

function applyConfigToProcessEnv(config: ValidatedSetupConfig): void {
  process.env.PORT = String(config.serverPort);
  process.env.APP_URL = config.appUrl;
  process.env.API_RATE_LIMIT_PER_MIN = String(config.apiRateLimitPerMin);
  process.env.DB_DIALECT = config.dialect;

  if (config.dialect === 'mysql') {
    process.env.MYSQL_HOST = config.host;
    process.env.MYSQL_PORT = String(config.port);
    process.env.MYSQL_DATABASE = config.database;
    process.env.MYSQL_USER = config.user;
    process.env.MYSQL_PASSWORD = config.password;
    process.env.MYSQL_SSL_MODE = config.sslMode;
    process.env.MYSQL_SSL_CA_PATH = config.sslCaPath;
    process.env.MYSQL_POOL_LIMIT = String(config.poolLimit);
    process.env.MYSQL_QUEUE_LIMIT = String(DATABASE_POOL_DEFAULTS.mysql.queueLimit);
    process.env.MYSQL_MAX_IDLE = String(DATABASE_POOL_DEFAULTS.mysql.maxIdle);
    process.env.MYSQL_IDLE_TIMEOUT_MS = String(DATABASE_POOL_DEFAULTS.mysql.idleTimeoutMs);
    process.env.MYSQL_CONNECT_TIMEOUT_MS = String(DATABASE_POOL_DEFAULTS.mysql.connectTimeoutMs);
  } else {
    process.env.SQL_HOST = config.host;
    process.env.SQL_DB_NAME = config.database;
    process.env.SQL_USER = config.user;
    process.env.SQL_PASSWORD = config.password;
    process.env.SQL_ADMIN_USER = config.adminUser;
    process.env.SQL_ADMIN_PASSWORD = config.adminPassword;
    process.env.PG_POOL_MAX = String(config.poolLimit);
    process.env.PG_IDLE_TIMEOUT_MS = String(DATABASE_POOL_DEFAULTS.postgresql.idleTimeoutMs);
    process.env.PG_CONNECT_TIMEOUT_MS = String(DATABASE_POOL_DEFAULTS.postgresql.connectTimeoutMs);
    process.env.PG_STATEMENT_TIMEOUT_MS = String(DATABASE_POOL_DEFAULTS.postgresql.statementTimeoutMs);
  }
}

export async function applyFirstTimeSetup(
  rootDir: string,
  config: ValidatedSetupConfig
): Promise<{ connection: ConnectionTestResult; schemaApplied: boolean }> {
  // 1. Verify connection before writing any files
  const connection = await testDatabaseConnection(config);

  // 2. Write `.env` atomically with strict 0600 permissions
  const envPath = path.join(rootDir, '.env');
  const tmpEnvPath = path.join(rootDir, `.env.tmp.${process.pid}`);
  fs.writeFileSync(tmpEnvPath, buildSetupEnvContent(config), { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(tmpEnvPath, 0o600);
  } catch {
    // Non-POSIX filesystems
  }
  fs.renameSync(tmpEnvPath, envPath);

  // 3. Apply environment variables in-memory so the server transitions immediately
  applyConfigToProcessEnv(config);

  // 4. Initialize schema & 100K+ scale indexes if requested
  let schemaApplied = false;
  if (config.applySchema) {
    if (config.dialect === 'mysql') {
      const mysql = await import('mysql2/promise');
      const schemaSql = fs.readFileSync(
        path.join(rootDir, 'database', 'mysql', 'schema.sql'),
        'utf8'
      );
      const statements = schemaSql
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter(Boolean);

      const conn = await mysql.createConnection({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        ssl: buildMySqlSslOption(config),
        multipleStatements: false,
        connectTimeout: 15_000,
      });

      try {
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
        await conn.changeUser({ database: config.database });
        for (const stmt of statements) {
          await conn.query(stmt);
        }
      } finally {
        await conn.end();
      }

      const migrateScript = path.join(rootDir, 'scripts', 'migrate-mysql-scale.mjs');
      if (fs.existsSync(migrateScript)) {
        execFileSync(process.execPath, [migrateScript], {
          cwd: rootDir,
          stdio: 'pipe',
          env: { ...process.env },
        });
      }
      schemaApplied = true;
    } else {
      execFileSync('npx', ['drizzle-kit', 'push', '--config=src/db/drizzle.config.ts'], {
        cwd: rootDir,
        stdio: 'pipe',
        env: { ...process.env },
      });
      schemaApplied = true;
    }
  }

  // 5. Permanently seal first-time setup with SHA-256 lock file (mode 0600)
  writeSetupLock(rootDir, {
    dialect: config.dialect,
    setupSource: 'web-wizard',
  });

  return { connection, schemaApplied };
}
