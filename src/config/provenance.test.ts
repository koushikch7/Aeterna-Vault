import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AETERNA_PROVENANCE,
  REQUIRED_LICENSE_MARKERS,
  REQUIRED_NOTICE_MARKERS,
} from './provenance.ts';

const ROOT_DIR = process.cwd();

test('LICENSE and NOTICE preserve intact Aeterna Vault author and commercial restriction terms', () => {
  const licenseText = fs.readFileSync(path.join(ROOT_DIR, 'LICENSE'), 'utf8');
  for (const marker of REQUIRED_LICENSE_MARKERS) {
    assert.ok(licenseText.includes(marker), `LICENSE missing required marker: ${marker}`);
  }

  const noticeText = fs.readFileSync(path.join(ROOT_DIR, 'NOTICE'), 'utf8');
  for (const marker of REQUIRED_NOTICE_MARKERS) {
    assert.ok(noticeText.includes(marker), `NOTICE missing required marker: ${marker}`);
  }
});

test('SECURITY.md, RFC 9116 security.txt, and package.json attribution remain intact', () => {
  const securityMd = fs.readFileSync(path.join(ROOT_DIR, 'SECURITY.md'), 'utf8');
  assert.ok(securityMd.includes(AETERNA_PROVENANCE.authorEmail));

  const securityTxt = fs.readFileSync(
    path.join(ROOT_DIR, 'public/.well-known/security.txt'),
    'utf8'
  );
  assert.ok(securityTxt.includes(`Contact: ${AETERNA_PROVENANCE.securityContact}`));

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE');
  assert.ok(String(pkg.author).includes(AETERNA_PROVENANCE.authorName));
});
