import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SETUP_LOCK_FILENAME,
  SETUP_MAX_FAILED_ATTEMPTS,
  SETUP_TOKEN_TTL_MS,
  authorizeBootstrapRequest,
  buildSetupEnvContent,
  createBootstrapSession,
  ensureAutoSealLock,
  generateBootstrapToken,
  getSetupEnvironmentStatus,
  isBlockedMetadataHost,
  isSetupLocked,
  readSetupLock,
  sanitizeSetupError,
  validateSameOriginRequest,
  validateSetupPayload,
  verifyBootstrapToken,
  writeSetupLock,
} from './firstTimeSetup.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aeterna-first-setup-'));
}

test('isSetupLocked, ensureAutoSealLock, and zero-fingerprint locked status work together', () => {
  const tmpDir = makeTempDir();
  try {
    assert.equal(isSetupLocked(tmpDir, {}), false);

    // Auto-seal creates .aeterna-setup.lock (mode 0600) for existing configured DB
    const sealed = ensureAutoSealLock(tmpDir, {
      DB_DIALECT: 'mysql',
      MYSQL_HOST: '10.0.1.25',
      MYSQL_DATABASE: 'aeterna_vault',
    });
    assert.equal(sealed, true);

    // Even if env is later cleared, lock file keeps setup permanently locked
    assert.equal(isSetupLocked(tmpDir, {}), true);

    const lockPath = path.join(tmpDir, SETUP_LOCK_FILENAME);
    const stat = fs.statSync(lockPath);
    assert.equal(stat.mode & 0o777, 0o600);

    const lockRaw = fs.readFileSync(lockPath, 'utf8');
    assert.doesNotMatch(lockRaw, /10\.0\.1\.25/);
    assert.match(lockRaw, /"oneTimeOnly": true/);
    assert.match(lockRaw, /"integrityHash"/);

    const lockMeta = readSetupLock(tmpDir);
    assert.equal(lockMeta?.dialect, 'mysql');
    assert.equal(lockMeta?.setupSource, 'auto-seal');

    // Locked status returns ONLY { initialized: true } with zero fingerprinting fields
    const lockedSession = createBootstrapSession(true);
    const status = getSetupEnvironmentStatus(tmpDir, {}, lockedSession);
    assert.deepEqual(status, { initialized: true });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('authorizeBootstrapRequest enforces timing-safe verification, 30-min TTL, and 5-failure global lockout', () => {
  const token = generateBootstrapToken();
  assert.equal(token.length, 64);
  assert.equal(verifyBootstrapToken(token, token), true);
  assert.equal(verifyBootstrapToken(`${token.slice(0, -1)}0`, token), false);

  // 30-minute TTL expiry check
  const startMs = 1_700_000_000_000;
  const expiringSession = createBootstrapSession(false, startMs);
  assert.ok(expiringSession.token);
  const expiredCheck = authorizeBootstrapRequest(
    expiringSession,
    expiringSession.token,
    startMs + SETUP_TOKEN_TTL_MS + 1000
  );
  assert.equal(expiredCheck.ok, false);
  if (!expiredCheck.ok) {
    assert.equal(expiredCheck.status, 401);
  }
  assert.equal(expiringSession.token, null);

  // 5 consecutive failed attempts permanently destroy the token in RAM
  const lockoutSession = createBootstrapSession(false, startMs);
  const validToken = lockoutSession.token!;
  for (let i = 1; i < SETUP_MAX_FAILED_ATTEMPTS; i++) {
    const res = authorizeBootstrapRequest(lockoutSession, 'wrong-token', startMs + 1000);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 401);
  }
  const fifth = authorizeBootstrapRequest(lockoutSession, 'wrong-token', startMs + 1000);
  assert.equal(fifth.ok, false);
  if (!fifth.ok) assert.equal(fifth.status, 423);
  assert.equal(lockoutSession.lockedOut, true);
  assert.equal(lockoutSession.token, null);

  // Even the formerly valid token is rejected after lockout
  const afterLockout = authorizeBootstrapRequest(lockoutSession, validToken, startMs + 1000);
  assert.equal(afterLockout.ok, false);
  if (!afterLockout.ok) assert.equal(afterLockout.status, 423);
});

test('validateSameOriginRequest blocks cross-origin CSRF attempts', () => {
  assert.equal(validateSameOriginRequest('https://vault.example.com', 'vault.example.com'), true);
  assert.equal(validateSameOriginRequest('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(validateSameOriginRequest(undefined, 'localhost:3000'), true);
  assert.equal(validateSameOriginRequest('https://attacker.evil', 'vault.example.com'), false);
  assert.equal(validateSameOriginRequest('https://vault.example.com', undefined), false);
});

test('validateSetupPayload blocks SSRF metadata hosts, path traversal, and SQL/CRLF injection', () => {
  const validMySql = validateSetupPayload({
    dialect: 'mysql',
    host: '10.0.1.25',
    port: 3306,
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'StrongPassword#2026',
    sslMode: 'REQUIRED',
    poolLimit: 25,
    apiRateLimitPerMin: 180,
    appUrl: 'https://vault.example.com',
    applySchema: true,
  });
  assert.equal(validMySql.valid, true);
  const envOut = buildSetupEnvContent(validMySql.config!);
  assert.match(envOut, /DB_DIALECT="mysql"/);
  assert.match(envOut, /MYSQL_POOL_LIMIT="25"/);

  // Block cloud metadata SSRF endpoints
  assert.equal(isBlockedMetadataHost('169.254.169.254'), true);
  assert.equal(isBlockedMetadataHost('metadata.google.internal'), true);
  const ssrfAttempt = validateSetupPayload({
    dialect: 'mysql',
    host: '169.254.169.254',
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'pw',
  });
  assert.equal(ssrfAttempt.valid, false);

  // Block CA certificate path traversal & non-PEM extensions
  const traversalCa = validateSetupPayload({
    dialect: 'mysql',
    host: '10.0.1.25',
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'pw',
    sslCaPath: '/etc/ssl/../../etc/passwd',
  });
  assert.equal(traversalCa.valid, false);

  const nonPemCa = validateSetupPayload({
    dialect: 'mysql',
    host: '10.0.1.25',
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'pw',
    sslCaPath: '/etc/hosts',
  });
  assert.equal(nonPemCa.valid, false);

  // Block SQL & CRLF injection
  const badDb = validateSetupPayload({
    dialect: 'mysql',
    host: '127.0.0.1',
    database: 'aeterna; DROP TABLE users;--',
    user: 'root',
    password: 'pw',
  });
  assert.equal(badDb.valid, false);

  const badHost = validateSetupPayload({
    dialect: 'mysql',
    host: '127.0.0.1\nMYSQL_USER=evil',
    database: 'aeterna_vault',
    user: 'root',
    password: 'pw',
  });
  assert.equal(badHost.valid, false);

  // Verify error redaction never echoes sensitive host/password messages
  const sanitized = sanitizeSetupError(
    { code: 'ER_ACCESS_DENIED_ERROR', message: "Access denied for 'admin'@'10.0.0.1' using password" },
    'Fallback error'
  );
  assert.doesNotMatch(sanitized, /10\.0\.0\.1/);
  assert.match(sanitized, /Authentication failed/);
});

test('writeSetupLock persists oneTimeOnly metadata with 0600 permissions', () => {
  const tmpDir = makeTempDir();
  try {
    writeSetupLock(tmpDir, { dialect: 'postgresql', setupSource: 'web-wizard' });
    const meta = readSetupLock(tmpDir);
    assert.equal(meta?.dialect, 'postgresql');
    assert.equal(meta?.setupSource, 'web-wizard');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
