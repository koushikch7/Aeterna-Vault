#!/usr/bin/env node
/**
 * Aeterna Vault — License, Security Contact & Attribution Integrity Verifier
 *
 * Ensures LICENSE, NOTICE, SECURITY.md, public/.well-known/security.txt,
 * and package.json preserve intact author attribution and license metadata.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function assertFileContains(relPath, requiredSnippets) {
  const fullPath = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing required governance file: ${relPath}`);
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  for (const snippet of requiredSnippets) {
    if (!content.includes(snippet)) {
      throw new Error(`Integrity check failed in ${relPath}: missing "${snippet}"`);
    }
  }
}

function main() {
  assertFileContains('LICENSE', [
    'AETERNA VAULT SOURCE-AVAILABLE PERSONAL-USE LICENSE',
    'Koushik Chalasani',
    'koushik.ch7@gmail.com',
    'PRIOR EXPRESS WRITTEN APPROVAL',
  ]);

  assertFileContains('NOTICE', [
    'Aeterna Vault',
    'Koushik Chalasani',
    'koushik.ch7@gmail.com',
  ]);

  assertFileContains('SECURITY.md', [
    'koushik.ch7@gmail.com',
    'OWASP ASVS Level 2',
  ]);

  assertFileContains('public/.well-known/security.txt', [
    'Contact: mailto:koushik.ch7@gmail.com',
    'Expires:',
  ]);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  if (pkg.license !== 'SEE LICENSE IN LICENSE') {
    throw new Error(`package.json license must be "SEE LICENSE IN LICENSE" (found "${pkg.license}")`);
  }
  if (!String(pkg.author || '').includes('Koushik Chalasani')) {
    throw new Error('package.json author attribution is missing or altered.');
  }

  console.log('[PASS] License, NOTICE, SECURITY.md, security.txt, and package attribution verified.');
}

try {
  main();
} catch (err) {
  console.error('[FAIL]', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
