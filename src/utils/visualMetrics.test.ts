import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePolicyCoverageSummary,
  computeVaultOverviewMetrics,
  evaluatePassphraseStrength,
  getInitials,
} from './visualMetrics';
import type {
  DecryptedVaultItem,
  NomineeKeyShare,
  NomineeRecord,
  PolicyItemRule,
  ReleasePolicyRecord,
} from '../types/vault';

test('evaluatePassphraseStrength scores empty, weak, strong, and vault-grade passphrases', () => {
  const empty = evaluatePassphraseStrength('');
  assert.equal(empty.score, 0);
  assert.equal(empty.label, 'Empty');

  const weak = evaluatePassphraseStrength('abc123');
  assert.equal(weak.score, 1);
  assert.equal(weak.hasLength, false);

  const strong = evaluatePassphraseStrength('AeternaVault2026');
  assert.ok(strong.score >= 3);
  assert.equal(strong.hasLength, true);
  assert.equal(strong.hasMixedCase, true);
  assert.equal(strong.hasNumberOrSymbol, true);

  const vaultGrade = evaluatePassphraseStrength('Aeterna-Demo-Vault-2026!');
  assert.equal(vaultGrade.score, 4);
  assert.equal(vaultGrade.label, 'Vault-Grade');
  assert.ok(vaultGrade.entropyBits >= 100);
});

test('getInitials extracts crisp 2-letter monograms ignoring honorific suffixes', () => {
  assert.equal(getInitials('Elena Vance'), 'EV');
  assert.equal(getInitials('David Chen, Esq.'), 'DC');
  assert.equal(getInitials('Priya'), 'PR');
  assert.equal(getInitials(''), 'AV');
});

test('computeVaultOverviewMetrics calculates category counts and armed Shamir coverage accurately', () => {
  const items = [
    { record: { id: 'i1', type: 'SECRET' } },
    { record: { id: 'i2', type: 'DOCUMENT' } },
    { record: { id: 'i3', type: 'DOCUMENT' } },
    { record: { id: 'i4', type: 'CONFESSION' } },
  ] as unknown as DecryptedVaultItem[];

  const shares = [
    { vaultItemId: 'i1' },
    { vaultItemId: 'i1' },
    { vaultItemId: 'i2' },
  ] as unknown as NomineeKeyShare[];

  const nominees = [
    { id: 'n1', status: 'VERIFIED', publicKeyB64: 'pk1' },
    { id: 'n2', status: 'UNREACHABLE', publicKeyB64: 'pk2' },
    { id: 'n3', status: 'PENDING_KEY' },
  ] as unknown as NomineeRecord[];

  const metrics = computeVaultOverviewMetrics(items, shares, nominees);
  assert.equal(metrics.totalItems, 4);
  assert.equal(metrics.armedItems, 2);
  assert.equal(metrics.armedPercent, 50);
  assert.equal(metrics.totalShares, 3);
  assert.equal(metrics.verifiedNominees, 1);
  assert.equal(metrics.totalNominees, 3);

  const docCategory = metrics.categories.find((c) => c.type === 'DOCUMENT');
  assert.equal(docCategory?.count, 2);
  assert.equal(docCategory?.percentage, 50);
});

test('computePolicyCoverageSummary counts active, escalating, released, and unique covered items', () => {
  const policies = [
    { id: 'p1', state: 'ACTIVE' },
    { id: 'p2', state: 'ALERT_2_SENT' },
    { id: 'p3', state: 'RELEASED' },
  ] as unknown as ReleasePolicyRecord[];

  const rules = [
    { policyId: 'p1', vaultItemId: 'i1' },
    { policyId: 'p2', vaultItemId: 'i1' },
    { policyId: 'p3', vaultItemId: 'i2' },
  ] as unknown as PolicyItemRule[];

  const summary = computePolicyCoverageSummary(policies, rules, 4);
  assert.equal(summary.activePolicies, 1);
  assert.equal(summary.escalatingPolicies, 1);
  assert.equal(summary.releasedPolicies, 1);
  assert.equal(summary.coveredItemCount, 2);
  assert.equal(summary.coveragePercent, 50);
});
