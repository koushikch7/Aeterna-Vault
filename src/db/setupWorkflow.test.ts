import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSetupArgs, parseEnvFile, buildEnvLines } from '../../scripts/setup.mjs';

const ROOT_DIR = path.resolve(process.cwd());

test('parseSetupArgs parses hands-free CLI flags accurately', () => {
  const parsed = parseSetupArgs([
    '--yes',
    '--dry-run',
    '--dialect=mysql',
    '--host=10.0.1.25',
    '--port=3306',
    '--database=aeterna_vault',
    '--user=aeterna_app',
    '--ssl-mode=verify_ca',
    '--ssl-ca=/etc/ssl/oci-ca.pem',
    '--apply-schema',
    '--skip-verify',
    '--server-port=3000',
    '--app-url=https://vault.example.com',
  ]) as Record<string, unknown>;

  assert.equal(parsed.yes, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.dialect, 'mysql');
  assert.equal(parsed.host, '10.0.1.25');
  assert.equal(parsed.port, '3306');
  assert.equal(parsed.database, 'aeterna_vault');
  assert.equal(parsed.user, 'aeterna_app');
  assert.equal(parsed.sslMode, 'VERIFY_CA');
  assert.equal(parsed.sslCaPath, '/etc/ssl/oci-ca.pem');
  assert.equal(parsed.applySchema, true);
  assert.equal(parsed.verify, false);
  assert.equal(parsed.serverPort, '3000');
  assert.equal(parsed.appUrl, 'https://vault.example.com');
});

test('buildEnvLines generates MySQL 100K+ scale defaults and round-trips via parseEnvFile', () => {
  const envText = buildEnvLines({
    dialect: 'mysql',
    serverPort: '3000',
    appUrl: 'https://vault.example.com',
    host: 'db.internal.oci',
    port: '3306',
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'p@ss"word\\123',
    sslMode: 'REQUIRED',
    sslCaPath: '',
  });

  const tmpPath = path.join(os.tmpdir(), `aeterna-setup-test-${Date.now()}.env`);
  try {
    fs.writeFileSync(tmpPath, envText, { encoding: 'utf8', mode: 0o600 });
    const parsed = parseEnvFile(tmpPath) as Record<string, string>;

    assert.equal(parsed.DB_DIALECT, 'mysql');
    assert.equal(parsed.MYSQL_HOST, 'db.internal.oci');
    assert.equal(parsed.MYSQL_PORT, '3306');
    assert.equal(parsed.MYSQL_DATABASE, 'aeterna_vault');
    assert.equal(parsed.MYSQL_USER, 'aeterna_app');
    assert.equal(parsed.MYSQL_PASSWORD, 'p@ss"word\\123');
    assert.equal(parsed.MYSQL_SSL_MODE, 'REQUIRED');
    assert.equal(parsed.MYSQL_POOL_LIMIT, '25');
    assert.equal(parsed.MYSQL_QUEUE_LIMIT, '200');
    assert.equal(parsed.MYSQL_MAX_IDLE, '10');
    assert.equal(parsed.API_RATE_LIMIT_PER_MIN, '180');
  } finally {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
  }
});

test('buildEnvLines generates PostgreSQL defaults with admin fallback', () => {
  const envText = buildEnvLines({
    dialect: 'postgresql',
    serverPort: '3000',
    appUrl: 'http://localhost:3000',
    host: 'localhost',
    database: 'aeterna_vault',
    user: 'aeterna_app',
    password: 'pg-test-secret',
  });

  assert.match(envText, /DB_DIALECT="postgresql"/);
  assert.match(envText, /SQL_HOST="localhost"/);
  assert.match(envText, /SQL_DB_NAME="aeterna_vault"/);
  assert.match(envText, /SQL_ADMIN_USER="aeterna_app"/);
  assert.match(envText, /PG_POOL_MAX="25"/);
  assert.match(envText, /PG_STATEMENT_TIMEOUT_MS="15000"/);
});

test('Hands-free installer and Docker container hardening invariants hold', () => {
  const installScript = fs.readFileSync(path.join(ROOT_DIR, 'install.sh'), 'utf8');
  assert.match(installScript, /set -euo pipefail/);
  assert.match(installScript, /scripts\/setup\.mjs/);
  assert.match(installScript, /scripts\/doctor\.mjs/);

  const dockerfile = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /EXPOSE 3000/);

  const dockerignore = fs.readFileSync(path.join(ROOT_DIR, '.dockerignore'), 'utf8');
  assert.match(dockerignore, /^\.env$/m);
  assert.match(dockerignore, /^\.env\.\*$/m);

  const compose = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /local-mysql/);
  assert.match(compose, /local-postgres/);
  assert.match(compose, /database\/mysql\/schema\.sql/);
});
