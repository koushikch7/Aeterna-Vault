#!/usr/bin/env node
/**
 * Aeterna Vault — Interactive & Hands-Free Setup Wizard
 *
 * Supports both guided interactive setup and zero-prompt CI / automation mode (`--yes`).
 * Configures PostgreSQL / Google Cloud SQL or MySQL 8.0+ / Oracle HeatWave MySQL,
 * writes a secure local `.env` (permissions 0600) with 100K+ scale pool defaults,
 * installs the MySQL runtime driver when needed, applies the schema + composite indexes,
 * and verifies live database connectivity.
 *
 * Usage:
 *   npm run setup                                       # Interactive wizard
 *   npm run setup -- --yes                              # Hands-free using existing .env or env vars
 *   MYSQL_PASSWORD=... npm run setup -- --yes \
 *     --dialect=mysql --host=10.0.1.25 --port=3306 \
 *     --database=aeterna_vault --user=aeterna_app       # Fully automated MySQL / HeatWave setup
 *   npm run setup -- --yes --dry-run                    # Validate config without writing or mutating DB
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { stdin as input, stdout as output } from 'node:process';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_ENV_PATH = path.join(ROOT_DIR, '.env');
const SETUP_LOCK_PATH = path.join(ROOT_DIR, '.aeterna-setup.lock');
const MYSQL_SCHEMA_PATH = path.join(ROOT_DIR, 'database', 'mysql', 'schema.sql');
const MYSQL_MIGRATE_SCRIPT = path.join(ROOT_DIR, 'scripts', 'migrate-mysql-scale.mjs');

const SAFE_DB_NAME_RE = /^[a-zA-Z0-9_$-]{1,64}$/;

export function parseSetupArgs(argv) {
  const args = {
    yes: false,
    dryRun: false,
    reconfigure: false,
    help: false,
    applySchema: null,
    verify: null,
    envFile: DEFAULT_ENV_PATH,
  };

  for (const token of argv) {
    if (token === '--yes' || token === '-y' || token === '--non-interactive') {
      args.yes = true;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--reconfigure' || token === '--force') {
      args.reconfigure = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--apply-schema') {
      args.applySchema = true;
    } else if (token === '--skip-schema') {
      args.applySchema = false;
    } else if (token === '--verify') {
      args.verify = true;
    } else if (token === '--skip-verify') {
      args.verify = false;
    } else if (token.startsWith('--dialect=')) {
      args.dialect = token.slice('--dialect='.length).trim().toLowerCase();
    } else if (token.startsWith('--host=')) {
      args.host = token.slice('--host='.length).trim();
    } else if (token.startsWith('--port=')) {
      args.port = token.slice('--port='.length).trim();
    } else if (token.startsWith('--database=') || token.startsWith('--db=')) {
      args.database = token.slice(token.indexOf('=') + 1).trim();
    } else if (token.startsWith('--user=')) {
      args.user = token.slice('--user='.length).trim();
    } else if (token.startsWith('--admin-user=')) {
      args.adminUser = token.slice('--admin-user='.length).trim();
    } else if (token.startsWith('--ssl-mode=')) {
      args.sslMode = token.slice('--ssl-mode='.length).trim().toUpperCase();
    } else if (token.startsWith('--ssl-ca=')) {
      args.sslCaPath = token.slice('--ssl-ca='.length).trim();
    } else if (token.startsWith('--app-url=')) {
      args.appUrl = token.slice('--app-url='.length).trim();
    } else if (token.startsWith('--server-port=')) {
      args.serverPort = token.slice('--server-port='.length).trim();
    } else if (token.startsWith('--env-file=')) {
      args.envFile = path.resolve(ROOT_DIR, token.slice('--env-file='.length).trim());
    }
  }

  return args;
}

export function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    out[key] = val;
  }
  return out;
}

function escapeEnvValue(val) {
  const safe = String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${safe}"`;
}

function normalizeDialect(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'mysql' || clean === 'heatwave' || clean === 'oracle-heatwave' || clean === '2') {
    return 'mysql';
  }
  return 'postgresql';
}

export function buildEnvLines(config) {
  const lines = [
    '# Generated by Aeterna Vault setup wizard',
    `PORT=${escapeEnvValue(config.serverPort)}`,
    `APP_URL=${escapeEnvValue(config.appUrl)}`,
    `API_RATE_LIMIT_PER_MIN=${escapeEnvValue(config.apiRateLimitPerMin || '180')}`,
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
      `MYSQL_SSL_CA_PATH=${escapeEnvValue(config.sslCaPath || '')}`,
      '',
      '# Production 100K+ Scale Connection Pool Defaults (adjust as needed)',
      `MYSQL_POOL_LIMIT=${escapeEnvValue(config.mysqlPoolLimit || '25')}`,
      `MYSQL_QUEUE_LIMIT=${escapeEnvValue(config.mysqlQueueLimit || '200')}`,
      `MYSQL_MAX_IDLE=${escapeEnvValue(config.mysqlMaxIdle || '10')}`,
      `MYSQL_IDLE_TIMEOUT_MS=${escapeEnvValue(config.mysqlIdleTimeoutMs || '60000')}`,
      `MYSQL_CONNECT_TIMEOUT_MS=${escapeEnvValue(config.mysqlConnectTimeoutMs || '15000')}`,
      ''
    );
  } else {
    lines.push(
      '# PostgreSQL / Google Cloud SQL Connection',
      `SQL_HOST=${escapeEnvValue(config.host)}`,
      `SQL_DB_NAME=${escapeEnvValue(config.database)}`,
      `SQL_USER=${escapeEnvValue(config.user)}`,
      `SQL_PASSWORD=${escapeEnvValue(config.password)}`,
      `SQL_ADMIN_USER=${escapeEnvValue(config.adminUser || config.user)}`,
      `SQL_ADMIN_PASSWORD=${escapeEnvValue(config.adminPassword || config.password)}`,
      '',
      '# Production 100K+ Scale Connection Pool Defaults (adjust as needed)',
      `PG_POOL_MAX=${escapeEnvValue(config.pgPoolMax || '25')}`,
      `PG_IDLE_TIMEOUT_MS=${escapeEnvValue(config.pgIdleTimeoutMs || '30000')}`,
      `PG_CONNECT_TIMEOUT_MS=${escapeEnvValue(config.pgConnectTimeoutMs || '15000')}`,
      `PG_STATEMENT_TIMEOUT_MS=${escapeEnvValue(config.pgStatementTimeoutMs || '15000')}`,
      ''
    );
  }

  return lines.join('\n');
}

async function promptSecret(label) {
  let muted = false;
  const mutableStdout = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) {
        output.write(chunk, encoding);
      }
      callback();
    },
  });
  const secretRl = readline.createInterface({
    input,
    output: mutableStdout,
    terminal: true,
  });
  try {
    output.write(label);
    muted = true;
    const answer = await secretRl.question('');
    output.write('\n');
    return answer;
  } finally {
    muted = false;
    secretRl.close();
  }
}

function buildMySqlSsl(config) {
  const mode = (config.sslMode || 'REQUIRED').toUpperCase();
  if (mode === 'DISABLED' || mode === 'OFF' || mode === 'FALSE') {
    return undefined;
  }
  if (config.sslCaPath && fs.existsSync(config.sslCaPath)) {
    return { ca: fs.readFileSync(config.sslCaPath, 'utf8'), rejectUnauthorized: true };
  }
  return { rejectUnauthorized: mode === 'VERIFY_CA' || mode === 'VERIFY_IDENTITY' };
}

async function ensureMySqlDriver() {
  const driverName = ['mysql', '2', '/promise'].join('');
  try {
    return await import(driverName);
  } catch {
    console.log('\nInstalling MySQL runtime driver...');
    execFileSync('npm', ['install', ['mysql', '2'].join('')], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    return await import(driverName);
  }
}

async function applyMySqlSchema(config) {
  if (!SAFE_DB_NAME_RE.test(config.database)) {
    throw new Error('Database name must contain only letters, numbers, underscores, hyphens, or $.');
  }
  const mysqlMod = await ensureMySqlDriver();
  const ssl = buildMySqlSsl(config);

  const ddl = fs.readFileSync(MYSQL_SCHEMA_PATH, 'utf8');
  const statements = ddl
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const safeDbName = config.database.replace(/`/g, '``');
  const connection = await mysqlMod.createConnection({
    host: config.host,
    port: Number(config.port),
    user: config.user,
    password: config.password,
    connectTimeout: 15000,
    ssl,
  });

  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await connection.query(`USE \`${safeDbName}\``);
    for (const stmt of statements) {
      await connection.query(stmt);
    }
    console.log(`\nApplied ${statements.length} MySQL schema statements to "${config.database}".`);
  } finally {
    await connection.end();
  }

  // Run idempotent 100K+ scale optimization script to ensure composite indexes + binary blob columns
  if (fs.existsSync(MYSQL_MIGRATE_SCRIPT)) {
    execFileSync(process.execPath, [MYSQL_MIGRATE_SCRIPT], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        MYSQL_HOST: config.host,
        MYSQL_PORT: String(config.port),
        MYSQL_DATABASE: config.database,
        MYSQL_USER: config.user,
        MYSQL_PASSWORD: config.password,
        MYSQL_SSL_MODE: config.sslMode,
        MYSQL_SSL_CA_PATH: config.sslCaPath || '',
      },
    });
  }
}

async function verifyMySqlConnection(config) {
  const mysqlMod = await ensureMySqlDriver();
  const conn = await mysqlMod.createConnection({
    host: config.host,
    port: Number(config.port),
    user: config.user,
    password: config.password,
    database: config.database,
    connectTimeout: 15000,
    ssl: buildMySqlSsl(config),
  });
  try {
    const [verRows] = await conn.query('SELECT VERSION() AS version');
    const [sslRows] = await conn.query("SHOW STATUS LIKE 'Ssl_cipher'");
    const [tblRows] = await conn.query(
      'SELECT COUNT(*) AS cnt FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
      [config.database]
    );
    const version = verRows[0]?.version || 'unknown';
    const sslCipher = sslRows[0]?.Value || 'NONE';
    const tableCount = Number(tblRows[0]?.cnt ?? 0);
    console.log(
      `Verified MySQL connection: version=${version} | TLS=${sslCipher} | tables=${tableCount}/11`
    );
  } finally {
    await conn.end();
  }
}

async function verifyPostgresConnection(config) {
  const { Client } = await import('pg');
  const client = new Client({
    host: config.host,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  try {
    const ver = await client.query('SELECT version()');
    const tbls = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'"
    );
    console.log(
      `Verified PostgreSQL connection: ${String(ver.rows[0]?.version || '').split(' ').slice(0, 2).join(' ')} | tables=${tbls.rows[0]?.cnt ?? 0}/11`
    );
  } finally {
    await client.end();
  }
}

function printHelp() {
  console.log(`
Aeterna Vault Setup Wizard (Interactive & Hands-Free)

Usage:
  npm run setup                                       Interactive setup
  npm run setup -- --yes                              Hands-free mode (uses flags, env vars, or existing .env)

Options:
  -y, --yes, --non-interactive   Run without prompts using CLI flags, environment variables, or existing .env
  --dialect=postgresql|mysql     Select database engine (default: existing .env or postgresql)
  --host=<hostname>              Database host or Unix socket path
  --port=<port>                  MySQL port (default: 3306)
  --database=<name>              Database name (default: aeterna_vault)
  --user=<username>              Database application user
  --admin-user=<username>        PostgreSQL admin user for Drizzle migrations
  --ssl-mode=<mode>              MySQL TLS mode: REQUIRED | VERIFY_CA | VERIFY_IDENTITY | DISABLED
  --ssl-ca=<path>                Optional CA certificate PEM path
  --app-url=<url>                Public application URL (default: http://localhost:3000)
  --server-port=<port>           Express listen port (default: 3000)
  --apply-schema / --skip-schema Apply or skip database schema creation (default: apply in --yes mode)
  --verify / --skip-verify       Run or skip live database connection test (default: verify in --yes mode)
  --env-file=<path>              Target env file path (default: .env)
  --reconfigure                  Explicitly override the first-time setup lock (.aeterna-setup.lock)
  --dry-run                      Validate & print resolved non-secret settings without writing or mutating DB
  -h, --help                     Show this help message

Tip: Pass database passwords via environment variables (MYSQL_PASSWORD or SQL_PASSWORD)
so secrets never appear in shell history.
`);
}

async function main() {
  const args = parseSetupArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  // Enforce first-time-only guard unless --reconfigure or --dry-run is explicitly requested
  if (!args.dryRun && !args.reconfigure && args.envFile === DEFAULT_ENV_PATH && fs.existsSync(SETUP_LOCK_PATH)) {
    console.log('\nFirst-time setup is already completed and locked (.aeterna-setup.lock).');
    console.log('To intentionally update an existing installation, run:');
    console.log('  npm run setup -- --reconfigure\n');
    return;
  }

  const existing = parseEnvFile(args.envFile);
  const envLookup = (key, fallback = '') => process.env[key] ?? existing[key] ?? fallback;

  let config;

  if (args.yes) {
    const dialect = normalizeDialect(args.dialect ?? envLookup('DB_DIALECT', 'postgresql'));
    const serverPort = args.serverPort || envLookup('PORT', '3000');
    const appUrl = args.appUrl || envLookup('APP_URL', 'http://localhost:3000');
    const apiRateLimitPerMin = envLookup('API_RATE_LIMIT_PER_MIN', '180');

    if (dialect === 'mysql') {
      const host = args.host || envLookup('MYSQL_HOST', '127.0.0.1');
      const port = args.port || envLookup('MYSQL_PORT', '3306');
      const database = args.database || envLookup('MYSQL_DATABASE', 'aeterna_vault');
      const user = args.user || envLookup('MYSQL_USER', 'aeterna_app');
      const password = envLookup('MYSQL_PASSWORD', '');
      const sslMode = (args.sslMode || envLookup('MYSQL_SSL_MODE', 'REQUIRED')).toUpperCase();
      const sslCaPath = args.sslCaPath ?? envLookup('MYSQL_SSL_CA_PATH', '');

      if (!password && !args.dryRun) {
        throw new Error(
          'Hands-free MySQL setup requires MYSQL_PASSWORD in the environment or existing .env file.'
        );
      }
      config = {
        dialect,
        serverPort,
        appUrl,
        apiRateLimitPerMin,
        host,
        port,
        database,
        user,
        password,
        sslMode,
        sslCaPath,
        mysqlPoolLimit: envLookup('MYSQL_POOL_LIMIT', '25'),
        mysqlQueueLimit: envLookup('MYSQL_QUEUE_LIMIT', '200'),
        mysqlMaxIdle: envLookup('MYSQL_MAX_IDLE', '10'),
        mysqlIdleTimeoutMs: envLookup('MYSQL_IDLE_TIMEOUT_MS', '60000'),
        mysqlConnectTimeoutMs: envLookup('MYSQL_CONNECT_TIMEOUT_MS', '15000'),
      };
    } else {
      const host = args.host || envLookup('SQL_HOST', 'localhost');
      const database = args.database || envLookup('SQL_DB_NAME', 'aeterna_vault');
      const user = args.user || envLookup('SQL_USER', 'aeterna_app');
      const password = envLookup('SQL_PASSWORD', '');
      const adminUser = args.adminUser || envLookup('SQL_ADMIN_USER', user);
      const adminPassword = envLookup('SQL_ADMIN_PASSWORD', password);

      if (!password && !args.dryRun) {
        throw new Error(
          'Hands-free PostgreSQL setup requires SQL_PASSWORD in the environment or existing .env file.'
        );
      }
      config = {
        dialect,
        serverPort,
        appUrl,
        apiRateLimitPerMin,
        host,
        database,
        user,
        password,
        adminUser,
        adminPassword,
        pgPoolMax: envLookup('PG_POOL_MAX', '25'),
        pgIdleTimeoutMs: envLookup('PG_IDLE_TIMEOUT_MS', '30000'),
        pgConnectTimeoutMs: envLookup('PG_CONNECT_TIMEOUT_MS', '15000'),
        pgStatementTimeoutMs: envLookup('PG_STATEMENT_TIMEOUT_MS', '15000'),
      };
    }
  } else {
    const rl = readline.createInterface({ input, output });
    try {
      console.log('\n=== Aeterna Vault — Installation & Database Setup ===\n');
      console.log('Select your relational database engine:');
      console.log('  1) PostgreSQL (Google Cloud SQL or self-hosted PostgreSQL 15+)');
      console.log('  2) MySQL 8.0+ / Oracle HeatWave MySQL\n');

      let dialect = args.dialect ? normalizeDialect(args.dialect) : '';
      if (!dialect) {
        const defaultChoice = envLookup('DB_DIALECT', 'postgresql') === 'mysql' ? '2' : '1';
        const choice = (await rl.question(`Database engine [1/2] (default: ${defaultChoice}): `)).trim();
        dialect = normalizeDialect(choice || defaultChoice);
      }

      const appUrl =
        args.appUrl ||
        (await rl.question(`Public Application URL (default: ${envLookup('APP_URL', 'http://localhost:3000')}): `)).trim() ||
        envLookup('APP_URL', 'http://localhost:3000');
      const serverPort =
        args.serverPort ||
        (await rl.question(`Server Port (default: ${envLookup('PORT', '3000')}): `)).trim() ||
        envLookup('PORT', '3000');

      if (dialect === 'mysql') {
        console.log('\n--- MySQL 8.0+ / Oracle HeatWave MySQL Configuration ---');
        const host =
          args.host ||
          (await rl.question(`MySQL Host (default: ${envLookup('MYSQL_HOST', '127.0.0.1')}): `)).trim() ||
          envLookup('MYSQL_HOST', '127.0.0.1');
        const port =
          args.port ||
          (await rl.question(`MySQL Port (default: ${envLookup('MYSQL_PORT', '3306')}): `)).trim() ||
          envLookup('MYSQL_PORT', '3306');
        const database =
          args.database ||
          (await rl.question(`Database Name (default: ${envLookup('MYSQL_DATABASE', 'aeterna_vault')}): `)).trim() ||
          envLookup('MYSQL_DATABASE', 'aeterna_vault');
        const user =
          args.user ||
          (await rl.question(`Database User (default: ${envLookup('MYSQL_USER', 'aeterna_app')}): `)).trim() ||
          envLookup('MYSQL_USER', 'aeterna_app');
        rl.pause();
        const enteredPw = await promptSecret('Database Password (hidden, leave blank to keep existing): ');
        rl.resume();
        const password = enteredPw || envLookup('MYSQL_PASSWORD', '');
        const sslMode =
          args.sslMode ||
          (
            await rl.question(
              `SSL Mode [REQUIRED | VERIFY_CA | VERIFY_IDENTITY | DISABLED] (default: ${envLookup('MYSQL_SSL_MODE', 'REQUIRED')}): `
            )
          )
            .trim()
            .toUpperCase() ||
          envLookup('MYSQL_SSL_MODE', 'REQUIRED');
        const sslCaPath =
          sslMode === 'VERIFY_CA' || sslMode === 'VERIFY_IDENTITY'
            ? (await rl.question(`Path to CA Certificate PEM file (optional): `)).trim() ||
              envLookup('MYSQL_SSL_CA_PATH', '')
            : '';

        config = {
          dialect,
          serverPort,
          appUrl,
          apiRateLimitPerMin: envLookup('API_RATE_LIMIT_PER_MIN', '180'),
          host,
          port,
          database,
          user,
          password,
          sslMode,
          sslCaPath,
          mysqlPoolLimit: envLookup('MYSQL_POOL_LIMIT', '25'),
          mysqlQueueLimit: envLookup('MYSQL_QUEUE_LIMIT', '200'),
          mysqlMaxIdle: envLookup('MYSQL_MAX_IDLE', '10'),
          mysqlIdleTimeoutMs: envLookup('MYSQL_IDLE_TIMEOUT_MS', '60000'),
          mysqlConnectTimeoutMs: envLookup('MYSQL_CONNECT_TIMEOUT_MS', '15000'),
        };
      } else {
        console.log('\n--- PostgreSQL / Cloud SQL Configuration ---');
        const host =
          args.host ||
          (await rl.question(`PostgreSQL Host or Unix Socket (default: ${envLookup('SQL_HOST', 'localhost')}): `)).trim() ||
          envLookup('SQL_HOST', 'localhost');
        const database =
          args.database ||
          (await rl.question(`Database Name (default: ${envLookup('SQL_DB_NAME', 'aeterna_vault')}): `)).trim() ||
          envLookup('SQL_DB_NAME', 'aeterna_vault');
        const user =
          args.user ||
          (await rl.question(`App User (default: ${envLookup('SQL_USER', 'aeterna_app')}): `)).trim() ||
          envLookup('SQL_USER', 'aeterna_app');
        rl.pause();
        const enteredPw = await promptSecret('App User Password (hidden, leave blank to keep existing): ');
        rl.resume();
        const password = enteredPw || envLookup('SQL_PASSWORD', '');
        const adminUser =
          args.adminUser ||
          (await rl.question(`Admin User for Drizzle migrations (default: ${envLookup('SQL_ADMIN_USER', user)}): `)).trim() ||
          envLookup('SQL_ADMIN_USER', user);
        rl.pause();
        const enteredAdminPw = await promptSecret('Admin Password (hidden, leave blank to reuse app password): ');
        rl.resume();
        const adminPassword = enteredAdminPw || envLookup('SQL_ADMIN_PASSWORD', password);

        config = {
          dialect,
          serverPort,
          appUrl,
          apiRateLimitPerMin: envLookup('API_RATE_LIMIT_PER_MIN', '180'),
          host,
          database,
          user,
          password,
          adminUser,
          adminPassword,
          pgPoolMax: envLookup('PG_POOL_MAX', '25'),
          pgIdleTimeoutMs: envLookup('PG_IDLE_TIMEOUT_MS', '30000'),
          pgConnectTimeoutMs: envLookup('PG_CONNECT_TIMEOUT_MS', '15000'),
          pgStatementTimeoutMs: envLookup('PG_STATEMENT_TIMEOUT_MS', '15000'),
        };
      }

      if (args.applySchema === null) {
        const applyChoice = (await rl.question('\nApply database schema & 100K+ scale indexes now? [Y/n]: '))
          .trim()
          .toLowerCase();
        args.applySchema = applyChoice === '' || applyChoice === 'y' || applyChoice === 'yes';
      }
      if (args.verify === null) {
        args.verify = true;
      }
    } finally {
      rl.close();
    }
  }

  const shouldApplySchema = args.applySchema ?? true;
  const shouldVerify = args.verify ?? true;

  if (args.dryRun) {
    console.log('\n[DRY RUN] Resolved Aeterna Vault setup configuration (secrets redacted):');
    console.log(
      JSON.stringify(
        {
          envFile: args.envFile,
          dialect: config.dialect,
          host: config.host,
          port: config.port || 'default',
          database: config.database,
          user: config.user,
          sslMode: config.sslMode || 'N/A',
          serverPort: config.serverPort,
          appUrl: config.appUrl,
          applySchema: shouldApplySchema,
          verify: shouldVerify,
        },
        null,
        2
      )
    );
    return;
  }

  fs.writeFileSync(args.envFile, buildEnvLines(config), { mode: 0o600 });
  fs.chmodSync(args.envFile, 0o600);
  console.log(`\nWrote configuration to ${args.envFile} (permissions 0600).`);

  if (shouldApplySchema) {
    if (config.dialect === 'mysql') {
      await applyMySqlSchema(config);
    } else {
      console.log('\nPushing PostgreSQL schema with Drizzle Kit...');
      execFileSync('npx', ['drizzle-kit', 'push', '--config=src/db/drizzle.config.ts'], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      });
    }
  }

  if (shouldVerify) {
    if (config.dialect === 'mysql') {
      await verifyMySqlConnection(config);
    } else {
      await verifyPostgresConnection(config);
    }
  }

  // Write permanent first-time setup lock (zero secrets)
  if (args.envFile === DEFAULT_ENV_PATH) {
    const lockPayload = JSON.stringify(
      {
        locked: true,
        lockedAt: new Date().toISOString(),
        dialect: config.dialect,
        setupSource: 'cli-setup',
      },
      null,
      2
    );
    fs.writeFileSync(SETUP_LOCK_PATH, `${lockPayload}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(SETUP_LOCK_PATH, 0o600);
    console.log(`Locked first-time installer (${SETUP_LOCK_PATH}, mode 0600).`);
  }

  console.log('\nSetup complete! Next steps:');
  console.log('  - Verify full system health:  npm run doctor');
  console.log('  - Start development server:   npm run dev');
  console.log('  - Or build for production:    npm run build && NODE_ENV=production npm start\n');
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isEntrypoint) {
  main().catch((err) => {
    console.error('\nSetup failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
