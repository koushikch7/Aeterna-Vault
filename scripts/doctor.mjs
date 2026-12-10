#!/usr/bin/env node
/**
 * Aeterna Vault — Hands-Free Environment & Database Preflight Doctor
 *
 * Performs read-only production readiness diagnostics across:
 *   1. Node.js runtime version (>= 20.19)
 *   2. `.env` configuration & `0600` file permissions
 *   3. Firebase Web Auth config (`firebase-applet-config.json`)
 *   4. Live SQL database connectivity & TLS cipher (MySQL / Oracle HeatWave or PostgreSQL)
 *   5. All 11 required zero-knowledge tables, 26 composite indexes, `sync_version`, and binary blob column
 *
 * Usage:
 *   npm run doctor
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EXPECTED_TABLES = [
  'users',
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

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const ok = major > 20 || (major === 20 && minor >= 19);
  return {
    name: 'Node.js runtime',
    ok,
    detail: `v${process.versions.node}${ok ? '' : ' (require >= 20.19.0)'}`,
  };
}

function checkEnvFile() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) {
    return {
      name: 'Local .env configuration',
      ok: false,
      detail: 'Missing .env — run `./install.sh` or `npm run setup`',
    };
  }
  const stat = fs.statSync(envPath);
  const modeOctal = (stat.mode & 0o777).toString(8).padStart(4, '0');
  const strictPerms = (stat.mode & 0o077) === 0;
  return {
    name: 'Local .env configuration',
    ok: true,
    detail: `present (mode ${modeOctal}${strictPerms ? '' : ' — tip: run chmod 600 .env'})`,
  };
}

function checkFirebaseConfig() {
  const cfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    return {
      name: 'Firebase Authentication config',
      ok: false,
      detail: 'Missing firebase-applet-config.json (required for Google Sign-In)',
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const ok = Boolean(parsed.projectId && parsed.apiKey && parsed.authDomain);
    return {
      name: 'Firebase Authentication config',
      ok,
      detail: ok ? `projectId=${parsed.projectId}` : 'Incomplete Firebase config fields',
    };
  } catch {
    return {
      name: 'Firebase Authentication config',
      ok: false,
      detail: 'Invalid JSON in firebase-applet-config.json',
    };
  }
}

function checkGovernanceFiles() {
  const required = ['LICENSE', 'NOTICE', 'SECURITY.md', 'public/.well-known/security.txt'];
  const missing = required.filter((rel) => !fs.existsSync(path.join(ROOT_DIR, rel)));
  return {
    name: 'License & security disclosure files',
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? 'LICENSE, NOTICE, SECURITY.md, and /.well-known/security.txt present'
        : `Missing: ${missing.join(', ')}`,
  };
}

async function checkMySqlDatabase() {
  const mysql = await import('mysql2/promise');
  const dbName = process.env.MYSQL_DATABASE || 'aeterna_vault';
  const sslMode = (process.env.MYSQL_SSL_MODE || 'REQUIRED').toUpperCase();
  const sslCaPath = process.env.MYSQL_SSL_CA_PATH;
  const ssl =
    sslMode === 'DISABLED'
      ? undefined
      : sslCaPath && fs.existsSync(sslCaPath)
      ? { ca: fs.readFileSync(sslCaPath, 'utf8'), rejectUnauthorized: true }
      : { rejectUnauthorized: sslMode === 'VERIFY_CA' || sslMode === 'VERIFY_IDENTITY' };

  const conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || '3306'),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: dbName,
    connectTimeout: 15000,
    ssl,
  });

  try {
    const [verRows] = await conn.query('SELECT VERSION() AS version');
    const [sslRows] = await conn.query("SHOW STATUS LIKE 'Ssl_cipher'");
    const [tblRows] = await conn.query(
      'SELECT TABLE_NAME, ROW_FORMAT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
      [dbName]
    );
    const [idxRows] = await conn.query(
      "SELECT COUNT(DISTINCT CONCAT(TABLE_NAME, '.', INDEX_NAME)) AS cnt FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND INDEX_NAME <> 'PRIMARY'",
      [dbName]
    );
    const [colRows] = await conn.query(
      `SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ?
         AND ((TABLE_NAME = 'users' AND COLUMN_NAME = 'sync_version')
           OR (TABLE_NAME = 'encrypted_blobs' AND COLUMN_NAME = 'ciphertext_bin'))`,
      [dbName]
    );

    const existingTables = new Set(tblRows.map((r) => String(r.TABLE_NAME).toLowerCase()));
    const missingTables = EXPECTED_TABLES.filter((t) => !existingTables.has(t));
    const nonDynamic = tblRows.filter((r) => String(r.ROW_FORMAT).toUpperCase() !== 'DYNAMIC');
    const indexCount = Number(idxRows[0]?.cnt ?? 0);
    const hasScaleCols = colRows.length === 2;

    return [
      {
        name: 'Database connectivity (MySQL / HeatWave)',
        ok: true,
        detail: `version=${verRows[0]?.version} | TLS=${sslRows[0]?.Value || 'NONE'} | db=${dbName}`,
      },
      {
        name: 'Schema tables (11 required)',
        ok: missingTables.length === 0,
        detail:
          missingTables.length === 0
            ? `11/11 tables present (${nonDynamic.length === 0 ? 'all ROW_FORMAT=DYNAMIC' : `${nonDynamic.length} non-dynamic`})`
            : `Missing: ${missingTables.join(', ')}`,
      },
      {
        name: '100K+ scale indexes & binary blobs',
        ok: indexCount >= 26 && hasScaleCols,
        detail: `${indexCount} secondary composite indexes | binary LONGBLOB & sync_version=${hasScaleCols ? 'ready' : 'run npm run db:optimize:mysql'}`,
      },
    ];
  } finally {
    await conn.end();
  }
}

async function checkPostgresDatabase() {
  const { Client } = await import('pg');
  const client = new Client({
    host: process.env.SQL_HOST,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  try {
    const ver = await client.query('SELECT version()');
    const tbls = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
    );
    const idxs = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_%'"
    );
    const existing = new Set(tbls.rows.map((r) => String(r.table_name)));
    const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));
    return [
      {
        name: 'Database connectivity (PostgreSQL)',
        ok: true,
        detail: `${String(ver.rows[0]?.version || '').split(' ').slice(0, 2).join(' ')} | db=${process.env.SQL_DB_NAME}`,
      },
      {
        name: 'Schema tables (11 required)',
        ok: missing.length === 0,
        detail: missing.length === 0 ? '11/11 tables present' : `Missing: ${missing.join(', ')}`,
      },
      {
        name: '100K+ scale composite indexes',
        ok: Number(idxs.rows[0]?.cnt ?? 0) >= 26,
        detail: `${idxs.rows[0]?.cnt ?? 0} composite indexes present`,
      },
    ];
  } finally {
    await client.end();
  }
}

async function main() {
  console.log('\n=== Aeterna Vault — Preflight Doctor ===\n');
  const checks = [
    checkNodeVersion(),
    checkEnvFile(),
    checkFirebaseConfig(),
    checkGovernanceFiles(),
  ];

  const dialectRaw = (process.env.DB_DIALECT || 'postgresql').trim().toLowerCase();
  const isMySql =
    dialectRaw === 'mysql' || dialectRaw === 'heatwave' || dialectRaw === 'oracle-heatwave';

  try {
    const dbChecks = isMySql ? await checkMySqlDatabase() : await checkPostgresDatabase();
    checks.push(...dbChecks);
  } catch (err) {
    checks.push({
      name: `Database connectivity (${isMySql ? 'MySQL' : 'PostgreSQL'})`,
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  let failed = 0;
  for (const check of checks) {
    const badge = check.ok ? '[PASS]' : '[FAIL]';
    console.log(`${badge} ${check.name}: ${check.detail}`);
    if (!check.ok) failed += 1;
  }

  console.log('');
  if (failed > 0) {
    console.error(`Doctor found ${failed} issue(s). Run \`npm run setup\` or \`./install.sh\` to fix.`);
    process.exit(1);
  }
  console.log('All preflight checks passed. Aeterna Vault is production-ready.');
}

main().catch((err) => {
  console.error('Doctor error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
