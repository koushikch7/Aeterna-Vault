import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MS_PER_DAY,
  calculateRequiredQuorum,
  evaluatePolicyEscalation,
  evaluateClaimQuorum,
  applyOwnerVetoOrCheckIn,
  getAuthorizedRulesForNominee,
  computeNomineePoolHealth,
} from './escalationEngine';
import type {
  ClaimSubmission,
  NomineeRecord,
  NomineeVote,
  PolicyItemRule,
  ReleasePolicyRecord,
} from '../types/vault';

const baseTime = Date.UTC(2026, 0, 1, 0, 0, 0);

const mockNominees: NomineeRecord[] = ['n1', 'n2', 'n3', 'n4'].map((id, idx) => ({
  id,
  userId: 'u1',
  name: `Nominee ${idx + 1}`,
  email: `nom${idx + 1}@example.com`,
  phone: `+1555000000${idx}`,
  relationship: 'Trustee',
  roleTag: 'Nominee',
  publicKeyB64: `PUB_${id}`,
  status: 'VERIFIED',
  lastVerifiedAt: baseTime,
  invitedAt: baseTime,
}));

const mockPolicy: ReleasePolicyRecord = {
  id: 'pol_1',
  userId: 'u1',
  name: 'Estate Policy',
  description: 'Primary estate',
  inactivityDays: 30,
  alertIntervalDays: 7,
  vetoWindowDays: 7,
  quorumType: 'PERCENTAGE',
  quorumPercent: 75,
  customThresholdCount: 3,
  requireProofDoc: true,
  assignedNomineeIds: ['n1', 'n2', 'n3', 'n4'],
  state: 'ACTIVE',
  stateChangedAt: baseTime,
  alertsSentCount: 0,
  createdAt: baseTime,
  updatedAt: baseTime,
};

test('Quorum threshold math enforces 100%, 75%, and custom counts', () => {
  assert.equal(calculateRequiredQuorum(4, 'PERCENTAGE', 75), 3);
  assert.equal(calculateRequiredQuorum(5, 'PERCENTAGE', 75), 4);
  assert.equal(calculateRequiredQuorum(4, 'ALL', 100), 4);
  assert.equal(calculateRequiredQuorum(5, 'CUSTOM_COUNT', 75, 2), 2);
});

test('4-Alert escalation advances deterministically through Alert 1, 2, 3 and Alert 4 Nominee Trigger', () => {
  // Day 29: still ACTIVE
  const r0 = evaluatePolicyEscalation(
    mockPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    undefined,
    [],
    baseTime + 29 * MS_PER_DAY
  );
  assert.equal(r0.updatedPolicy.state, 'ACTIVE');
  assert.equal(r0.transitioned, false);

  // Day 30: Alert 1
  const r1 = evaluatePolicyEscalation(
    r0.updatedPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    undefined,
    [],
    baseTime + 30 * MS_PER_DAY
  );
  assert.equal(r1.updatedPolicy.state, 'ALERT_1_SENT');
  assert.equal(r1.notifications.length, 1);
  assert.equal(r1.notifications[0].alertStep, 1);

  // Day 37: Alert 2
  const r2 = evaluatePolicyEscalation(
    r1.updatedPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    undefined,
    [],
    baseTime + 37 * MS_PER_DAY
  );
  assert.equal(r2.updatedPolicy.state, 'ALERT_2_SENT');

  // Day 44: Alert 3
  const r3 = evaluatePolicyEscalation(
    r2.updatedPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    undefined,
    [],
    baseTime + 44 * MS_PER_DAY
  );
  assert.equal(r3.updatedPolicy.state, 'ALERT_3_SENT');

  // Day 51: Alert 4 -> NOMINEE_TRIGGERED (4 nominee notifications)
  const r4 = evaluatePolicyEscalation(
    r3.updatedPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    undefined,
    [],
    baseTime + 51 * MS_PER_DAY
  );
  assert.equal(r4.updatedPolicy.state, 'NOMINEE_TRIGGERED');
  assert.equal(r4.notifications.length, 4);
  assert.equal(r4.notifications[0].alertStep, 4);
});

test('Quorum approval enters VETO_COOLING_WINDOW; Owner Veto immediately resets to ACTIVE and revokes claim', () => {
  const claimTime = baseTime + 52 * MS_PER_DAY;
  const triggeredPolicy: ReleasePolicyRecord = {
    ...mockPolicy,
    state: 'CLAIM_UNDER_REVIEW',
  };
  const claim: ClaimSubmission = {
    id: 'clm_1',
    policyId: 'pol_1',
    initiatedByNomineeId: 'n1',
    proofFileName: 'cert.pdf',
    proofMimeType: 'application/pdf',
    proofDocHash: 'abc123',
    proofCategory: 'DEATH_CERTIFICATE',
    ocrExtractedMeta: {
      documentType: 'Death Certificate',
      issuingAuthority: 'State Registry',
      referenceNumber: 'DC-991',
      issuedDate: '2026-02-20',
      subjectName: 'Elena',
      fileSizeBytes: 1024,
    },
    legalAttestationSigned: true,
    legalAttestationStatement: 'Signed under penalty of perjury',
    status: 'PENDING_QUORUM',
    vetoEndsAt: null,
    createdAt: claimTime,
    updatedAt: claimTime,
  };

  const votes: NomineeVote[] = ['n1', 'n2', 'n3'].map((nomId) => ({
    id: `v_${nomId}`,
    claimId: 'clm_1',
    policyId: 'pol_1',
    nomineeId: nomId,
    decision: 'APPROVE',
    submittedDecryptedSharesByItem: { itm_1: 'deadbeef' },
    comment: 'Verified',
    votedAt: claimTime,
  }));

  const qRes = evaluateClaimQuorum(
    triggeredPolicy,
    claim,
    votes,
    4,
    'Elena',
    'elena@example.com',
    '+1555',
    claimTime
  );
  assert.equal(qRes.quorumReached, true);
  assert.equal(qRes.updatedPolicy.state, 'VETO_COOLING_WINDOW');
  assert.equal(qRes.updatedClaim.vetoEndsAt, claimTime + 7 * MS_PER_DAY);

  // Owner exercises Veto before 7 days elapse
  const vetoRes = applyOwnerVetoOrCheckIn(
    [qRes.updatedPolicy],
    [qRes.updatedClaim],
    mockNominees,
    'Elena',
    claimTime + 2 * MS_PER_DAY,
    true
  );
  assert.equal(vetoRes.updatedPolicies[0].state, 'ACTIVE');
  assert.equal(vetoRes.updatedClaims[0].status, 'VETOED_REVOKED');
  assert.equal(vetoRes.revokedClaimsCount, 1);

  // If instead veto window elapses without owner check-in, policy transitions to RELEASED
  const relRes = evaluatePolicyEscalation(
    qRes.updatedPolicy,
    'Elena',
    'elena@example.com',
    '+1555',
    baseTime,
    mockNominees,
    qRes.updatedClaim,
    [],
    claimTime + 7 * MS_PER_DAY
  );
  assert.equal(relRes.updatedPolicy.state, 'RELEASED');
  assert.equal(relRes.updatedClaim?.status, 'RELEASED');
});

test('Item-level routing strictly restricts nominee visibility and pool health flags unreachable quorum drop', () => {
  const releasedPolicy: ReleasePolicyRecord = { ...mockPolicy, state: 'RELEASED' };
  const rules: PolicyItemRule[] = [
    {
      id: 'r1',
      policyId: 'pol_1',
      vaultItemId: 'itm_deed',
      recipientMode: 'SPECIFIC_NOMINEES',
      targetNomineeIds: ['n1', 'n2'],
      externalEmails: [],
      burnAfterRead: false,
    },
    {
      id: 'r2',
      policyId: 'pol_1',
      vaultItemId: 'itm_will',
      recipientMode: 'ALL_NOMINEES',
      targetNomineeIds: [],
      externalEmails: [],
      burnAfterRead: false,
    },
    {
      id: 'r3',
      policyId: 'pol_1',
      vaultItemId: 'itm_conf',
      recipientMode: 'PUBLIC_ONE_TIME_LINK',
      targetNomineeIds: [],
      externalEmails: [],
      publicRevealSlug: 'public-slug',
      burnAfterRead: true,
    },
  ];

  const n1Items = getAuthorizedRulesForNominee(releasedPolicy, rules, 'n1').map(
    (r) => r.vaultItemId
  );
  const n3Items = getAuthorizedRulesForNominee(releasedPolicy, rules, 'n3').map(
    (r) => r.vaultItemId
  );
  assert.deepEqual(n1Items, ['itm_deed', 'itm_will']);
  assert.deepEqual(n3Items, ['itm_will']);

  // Pool health drops below quorum when 2 of 4 become UNREACHABLE
  const degradedNominees = mockNominees.map((n, i) =>
    i >= 2 ? { ...n, status: 'UNREACHABLE' as const } : n
  );
  const health = computeNomineePoolHealth(mockPolicy, degradedNominees);
  assert.equal(health.isHealthy, false);
  assert.equal(health.verifiedCount, 2);
  assert.equal(health.requiredK, 3);
});

test('Automatic check-in on login refreshes healthy policies and vetoes active escalations/claims', () => {
  const loginTime = baseTime + 15 * MS_PER_DAY;

  // Healthy ACTIVE policy -> records OWNER_LOGIN_AUTO_CHECK_IN
  const healthyRes = applyOwnerVetoOrCheckIn(
    [mockPolicy],
    [],
    mockNominees,
    'Elena',
    loginTime,
    false,
    'AUTO_LOGIN'
  );
  assert.equal(healthyRes.resetPoliciesCount, 0);
  assert.equal(healthyRes.revokedClaimsCount, 0);
  assert.equal(healthyRes.auditEvents[0].action, 'OWNER_LOGIN_AUTO_CHECK_IN');
  assert.equal(healthyRes.updatedPolicies[0].state, 'ACTIVE');

  // Escalating policy during VETO_COOLING_WINDOW -> login auto-vetoes and revokes claim
  const coolingPolicy: ReleasePolicyRecord = {
    ...mockPolicy,
    state: 'VETO_COOLING_WINDOW',
    alertsSentCount: 4,
  };
  const pendingClaim: ClaimSubmission = {
    id: 'clm_auto_veto',
    policyId: 'pol_1',
    initiatedByNomineeId: 'n1',
    proofFileName: 'cert.pdf',
    proofMimeType: 'application/pdf',
    proofDocHash: 'hash123',
    proofCategory: 'DEATH_CERTIFICATE',
    ocrExtractedMeta: {
      documentType: 'Death Certificate',
      issuingAuthority: 'County Registry',
      referenceNumber: 'DC-777',
      issuedDate: '2026-02-20',
      subjectName: 'Elena',
      fileSizeBytes: 512,
    },
    legalAttestationSigned: true,
    legalAttestationStatement: 'Signed',
    status: 'VETO_COOLING',
    vetoEndsAt: loginTime + 5 * MS_PER_DAY,
    createdAt: loginTime - MS_PER_DAY,
    updatedAt: loginTime - MS_PER_DAY,
  };

  const vetoLoginRes = applyOwnerVetoOrCheckIn(
    [coolingPolicy],
    [pendingClaim],
    mockNominees,
    'Elena',
    loginTime,
    false,
    'AUTO_LOGIN'
  );
  assert.equal(vetoLoginRes.resetPoliciesCount, 1);
  assert.equal(vetoLoginRes.revokedClaimsCount, 1);
  assert.equal(vetoLoginRes.updatedPolicies[0].state, 'ACTIVE');
  assert.equal(vetoLoginRes.updatedPolicies[0].alertsSentCount, 0);
  assert.equal(vetoLoginRes.updatedClaims[0].status, 'VETOED_REVOKED');
  assert.equal(vetoLoginRes.auditEvents[0].action, 'OWNER_LOGIN_AUTO_VETO');
  assert.equal(vetoLoginRes.notifications.length, 4);
});
