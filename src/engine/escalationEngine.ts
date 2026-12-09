import type {
  AuditLogEntry,
  ClaimSubmission,
  NomineeRecord,
  NomineeVote,
  NotificationMessage,
  PolicyItemRule,
  PolicyState,
  QuorumType,
  ReleasePolicyRecord,
} from '../types/vault';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function calculateRequiredQuorum(
  totalNominees: number,
  quorumType: QuorumType,
  quorumPercent: number = 75,
  customThresholdCount: number = 2
): number {
  if (totalNominees <= 0) return 0;
  if (totalNominees === 1) return 1;
  switch (quorumType) {
    case 'ALL':
      return totalNominees;
    case 'PERCENTAGE': {
      const clampedPct = Math.max(1, Math.min(100, quorumPercent));
      return Math.max(1, Math.min(totalNominees, Math.ceil((clampedPct / 100) * totalNominees)));
    }
    case 'CUSTOM_COUNT':
      return Math.max(1, Math.min(totalNominees, Math.floor(customThresholdCount)));
  }
}

export interface PolicyTimingSummary {
  daysSinceCheckIn: number;
  daysUntilAlert1: number;
  alert1At: number;
  alert2At: number;
  alert3At: number;
  nomineeTriggerAt: number;
  nextMilestoneLabel: string;
  nextMilestoneDays: number;
}

export function computePolicyTiming(
  policy: ReleasePolicyRecord,
  lastCheckInAt: number,
  nowMs: number,
  activeClaim?: ClaimSubmission | null
): PolicyTimingSummary {
  const daysSinceCheckIn = Math.max(0, (nowMs - lastCheckInAt) / MS_PER_DAY);
  const alert1At = lastCheckInAt + policy.inactivityDays * MS_PER_DAY;
  const alert2At = alert1At + policy.alertIntervalDays * MS_PER_DAY;
  const alert3At = alert1At + 2 * policy.alertIntervalDays * MS_PER_DAY;
  const nomineeTriggerAt = alert1At + 3 * policy.alertIntervalDays * MS_PER_DAY;

  const daysUntilAlert1 = Math.max(0, (alert1At - nowMs) / MS_PER_DAY);

  let nextMilestoneLabel = 'Alert 1 check-in warning';
  let nextMilestoneDays = Math.max(0, Math.ceil((alert1At - nowMs) / MS_PER_DAY));

  if (policy.state === 'ALERT_1_SENT') {
    nextMilestoneLabel = 'Alert 2 escalation';
    nextMilestoneDays = Math.max(0, Math.ceil((alert2At - nowMs) / MS_PER_DAY));
  } else if (policy.state === 'ALERT_2_SENT') {
    nextMilestoneLabel = 'Alert 3 final warning';
    nextMilestoneDays = Math.max(0, Math.ceil((alert3At - nowMs) / MS_PER_DAY));
  } else if (policy.state === 'ALERT_3_SENT') {
    nextMilestoneLabel = 'Alert 4 nominee trigger';
    nextMilestoneDays = Math.max(0, Math.ceil((nomineeTriggerAt - nowMs) / MS_PER_DAY));
  } else if (policy.state === 'NOMINEE_TRIGGERED') {
    nextMilestoneLabel = 'Awaiting nominee claim proof';
    nextMilestoneDays = 0;
  } else if (policy.state === 'CLAIM_UNDER_REVIEW') {
    nextMilestoneLabel = 'Awaiting nominee quorum shares';
    nextMilestoneDays = 0;
  } else if (policy.state === 'VETO_COOLING_WINDOW' && activeClaim?.vetoEndsAt) {
    nextMilestoneLabel = 'Owner veto window closes';
    nextMilestoneDays = Math.max(0, Math.ceil((activeClaim.vetoEndsAt - nowMs) / MS_PER_DAY));
  } else if (policy.state === 'RELEASED') {
    nextMilestoneLabel = 'Legacy vault released';
    nextMilestoneDays = 0;
  } else if (policy.state === 'FROZEN_VETOED') {
    nextMilestoneLabel = 'Frozen by owner veto';
    nextMilestoneDays = 0;
  }

  return {
    daysSinceCheckIn,
    daysUntilAlert1,
    alert1At,
    alert2At,
    alert3At,
    nomineeTriggerAt,
    nextMilestoneLabel,
    nextMilestoneDays,
  };
}

export interface EscalationStepResult {
  updatedPolicy: ReleasePolicyRecord;
  updatedClaim?: ClaimSubmission;
  notifications: NotificationMessage[];
  auditEvents: Array<{
    actor: string;
    actorRole: AuditLogEntry['actorRole'];
    action: string;
    details: string;
    timestamp: number;
  }>;
  transitioned: boolean;
}

function makeId(prefix: string, seed: string): string {
  return `${prefix}_${seed}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Deterministic state machine advancing a single policy from ACTIVE through
 * ALERT_1_SENT -> ALERT_2_SENT -> ALERT_3_SENT -> NOMINEE_TRIGGERED,
 * and from VETO_COOLING_WINDOW -> RELEASED once vetoEndsAt elapses.
 */
export function evaluatePolicyEscalation(
  policy: ReleasePolicyRecord,
  ownerName: string,
  ownerEmail: string,
  ownerPhone: string,
  lastCheckInAt: number,
  nominees: NomineeRecord[],
  activeClaim: ClaimSubmission | undefined,
  policyRules: PolicyItemRule[],
  nowMs: number
): EscalationStepResult {
  const notifications: NotificationMessage[] = [];
  const auditEvents: EscalationStepResult['auditEvents'] = [];

  // Already terminal or frozen
  if (policy.state === 'RELEASED' || policy.state === 'FROZEN_VETOED') {
    return {
      updatedPolicy: policy,
      updatedClaim: activeClaim,
      notifications,
      auditEvents,
      transitioned: false,
    };
  }

  // Handle VETO_COOLING_WINDOW -> RELEASED transition
  if (policy.state === 'VETO_COOLING_WINDOW' && activeClaim?.vetoEndsAt) {
    if (nowMs >= activeClaim.vetoEndsAt) {
      const updatedPolicy: ReleasePolicyRecord = {
        ...policy,
        state: 'RELEASED',
        stateChangedAt: nowMs,
        updatedAt: nowMs,
      };
      const updatedClaim: ClaimSubmission = {
        ...activeClaim,
        status: 'RELEASED',
        updatedAt: nowMs,
      };

      const assignedNominees = nominees.filter((n) => policy.assignedNomineeIds.includes(n.id));
      for (const nom of assignedNominees) {
        notifications.push({
          id: makeId('notif', `${policy.id}_rel_${nom.id}`),
          policyId: policy.id,
          recipientName: nom.name,
          recipientAddress: nom.email,
          channels: ['EMAIL', 'IN_APP'],
          severity: 'CRITICAL',
          subject: `[Aeterna Vault] Policy Released — "${policy.name}"`,
          body: `The ${policy.vetoWindowDays}-day Owner Veto Cooling-Off Window has elapsed with no owner check-in. Quorum Shamir shares are ready to reconstruct authorized vault items in your Legacy Inbox.`,
          sentAt: nowMs,
        });
      }

      // External email recipients dispatch notifications
      const externalRules = policyRules.filter(
        (r) => r.policyId === policy.id && r.recipientMode === 'EXTERNAL_RECIPIENTS'
      );
      for (const rule of externalRules) {
        for (const extEmail of rule.externalEmails) {
          notifications.push({
            id: makeId('notif', `${policy.id}_ext_${extEmail}`),
            policyId: policy.id,
            recipientName: extEmail,
            recipientAddress: extEmail,
            channels: ['EMAIL'],
            severity: 'INFO',
            subject: `[Aeterna Vault] Scheduled Legacy Delivery from ${ownerName}`,
            body: `A conditional legacy record governed by "${policy.name}" has been released to your email address following verified nominee quorum approval.`,
            sentAt: nowMs,
          });
        }
      }

      // Public one-time confession broadcast notification
      const publicRules = policyRules.filter(
        (r) => r.policyId === policy.id && r.recipientMode === 'PUBLIC_ONE_TIME_LINK'
      );
      for (const rule of publicRules) {
        notifications.push({
          id: makeId('notif', `${policy.id}_pub_${rule.id}`),
          policyId: policy.id,
          recipientName: 'Public Broadcast Portal',
          recipientAddress: `/reveal/${rule.publicRevealSlug ?? rule.vaultItemId}`,
          channels: ['IN_APP'],
          severity: 'INFO',
          subject: `[Aeterna Vault] Public One-Time Confession Published`,
          body: `Public reveal link /reveal/${rule.publicRevealSlug ?? rule.vaultItemId} is now active${rule.burnAfterRead ? ' (Burn After First Read enabled)' : ''}.`,
          sentAt: nowMs,
        });
      }

      auditEvents.push({
        actor: 'Escalation Engine',
        actorRole: 'SYSTEM',
        action: 'POLICY_RELEASED',
        details: `Veto cooling-off window elapsed for "${policy.name}". Policy transitioned to RELEASED; cryptographic share reconstruction authorized.`,
        timestamp: nowMs,
      });

      return {
        updatedPolicy,
        updatedClaim,
        notifications,
        auditEvents,
        transitioned: true,
      };
    }

    return {
      updatedPolicy: policy,
      updatedClaim: activeClaim,
      notifications,
      auditEvents,
      transitioned: false,
    };
  }

  // NOMINEE_TRIGGERED or CLAIM_UNDER_REVIEW waits for nominee actions
  if (policy.state === 'NOMINEE_TRIGGERED' || policy.state === 'CLAIM_UNDER_REVIEW') {
    return {
      updatedPolicy: policy,
      updatedClaim: activeClaim,
      notifications,
      auditEvents,
      transitioned: false,
    };
  }

  // Evaluate inactivity clock for ACTIVE -> ALERT_1 -> ALERT_2 -> ALERT_3 -> NOMINEE_TRIGGERED
  const timing = computePolicyTiming(policy, lastCheckInAt, nowMs, activeClaim);

  const stageOrder: PolicyState[] = [
    'ACTIVE',
    'ALERT_1_SENT',
    'ALERT_2_SENT',
    'ALERT_3_SENT',
    'NOMINEE_TRIGGERED',
  ];
  const currentIdx = stageOrder.indexOf(policy.state);
  let targetIdx = currentIdx;

  if (nowMs >= timing.nomineeTriggerAt) {
    targetIdx = 4;
  } else if (nowMs >= timing.alert3At) {
    targetIdx = Math.max(targetIdx, 3);
  } else if (nowMs >= timing.alert2At) {
    targetIdx = Math.max(targetIdx, 2);
  } else if (nowMs >= timing.alert1At) {
    targetIdx = Math.max(targetIdx, 1);
  }

  if (targetIdx <= currentIdx) {
    return {
      updatedPolicy: policy,
      updatedClaim: activeClaim,
      notifications,
      auditEvents,
      transitioned: false,
    };
  }

  // Emit sequential alerts for every crossed threshold so none are skipped when time-traveling
  let alertsSentCount = policy.alertsSentCount;
  for (let step = currentIdx + 1; step <= targetIdx; step++) {
    if (step === 1) {
      alertsSentCount = Math.max(alertsSentCount, 1);
      notifications.push({
        id: makeId('notif', `${policy.id}_a1`),
        policyId: policy.id,
        recipientName: ownerName,
        recipientAddress: `${ownerEmail} · ${ownerPhone}`,
        channels: ['EMAIL', 'SMS', 'IN_APP'],
        severity: 'WARNING',
        alertStep: 1,
        subject: `Alert 1 of 3 — Inactivity threshold reached for "${policy.name}"`,
        body: `No vault check-in recorded for ${policy.inactivityDays} days. Click "I Am Alive — Veto & Reset" within ${policy.alertIntervalDays} days to cancel escalation.`,
        sentAt: nowMs,
      });
      auditEvents.push({
        actor: 'Escalation Engine',
        actorRole: 'SYSTEM',
        action: 'ALERT_1_DISPATCHED',
        details: `Dispatched Alert 1 (Email + SMS) to ${ownerEmail} for policy "${policy.name}" after ${policy.inactivityDays}d inactivity.`,
        timestamp: nowMs,
      });
    } else if (step === 2) {
      alertsSentCount = Math.max(alertsSentCount, 2);
      notifications.push({
        id: makeId('notif', `${policy.id}_a2`),
        policyId: policy.id,
        recipientName: ownerName,
        recipientAddress: `${ownerEmail} · ${ownerPhone}`,
        channels: ['EMAIL', 'SMS', 'WHATSAPP', 'IN_APP'],
        severity: 'URGENT',
        alertStep: 2,
        subject: `Alert 2 of 3 — High-Priority Check-In Warning for "${policy.name}"`,
        body: `You did not respond to Alert 1. Confirm liveness immediately or Alert 3 (final warning) will dispatch in ${policy.alertIntervalDays} days.`,
        sentAt: nowMs,
      });
      auditEvents.push({
        actor: 'Escalation Engine',
        actorRole: 'SYSTEM',
        action: 'ALERT_2_DISPATCHED',
        details: `Dispatched Alert 2 (Email + SMS + WhatsApp) to ${ownerEmail} for policy "${policy.name}".`,
        timestamp: nowMs,
      });
    } else if (step === 3) {
      alertsSentCount = Math.max(alertsSentCount, 3);
      notifications.push({
        id: makeId('notif', `${policy.id}_a3`),
        policyId: policy.id,
        recipientName: ownerName,
        recipientAddress: `${ownerEmail} · ${ownerPhone}`,
        channels: ['EMAIL', 'SMS', 'WHATSAPP', 'IN_APP'],
        severity: 'CRITICAL',
        alertStep: 3,
        subject: `Alert 3 of 3 — FINAL WARNING before Nominee Trigger ("${policy.name}")`,
        body: `Final owner warning. If no authenticated check-in is received within ${policy.alertIntervalDays} days, designated nominees will be notified to initiate claim verification.`,
        sentAt: nowMs,
      });
      auditEvents.push({
        actor: 'Escalation Engine',
        actorRole: 'SYSTEM',
        action: 'ALERT_3_DISPATCHED',
        details: `Dispatched Alert 3 (Final Warning) to ${ownerEmail} for policy "${policy.name}".`,
        timestamp: nowMs,
      });
    } else if (step === 4) {
      alertsSentCount = Math.max(alertsSentCount, 4);
      const assignedNominees = nominees.filter((n) => policy.assignedNomineeIds.includes(n.id));
      for (const nom of assignedNominees) {
        notifications.push({
          id: makeId('notif', `${policy.id}_a4_${nom.id}`),
          policyId: policy.id,
          recipientName: nom.name,
          recipientAddress: `${nom.email} · ${nom.phone}`,
          channels: ['EMAIL', 'SMS', 'WHATSAPP', 'IN_APP'],
          severity: 'CRITICAL',
          alertStep: 4,
          subject: `Alert 4 — Action Required: Nominee Claim Portal Opened for "${policy.name}"`,
          body: `${ownerName} missed all 3 inactivity warnings. Open the Nominee Claim Portal to verify unavailability${policy.requireProofDoc ? ' (supporting proof document required)' : ''} and participate in quorum voting.`,
          sentAt: nowMs,
        });
      }
      auditEvents.push({
        actor: 'Escalation Engine',
        actorRole: 'SYSTEM',
        action: 'ALERT_4_NOMINEE_TRIGGERED',
        details: `Policy "${policy.name}" transitioned to NOMINEE_TRIGGERED. Alert 4 dispatched to ${assignedNominees.length} designated nominee(s).`,
        timestamp: nowMs,
      });
    }
  }

  const nextState = stageOrder[targetIdx];
  return {
    updatedPolicy: {
      ...policy,
      state: nextState,
      stateChangedAt: nowMs,
      alertsSentCount,
      updatedAt: nowMs,
    },
    updatedClaim: activeClaim,
    notifications,
    auditEvents,
    transitioned: true,
  };
}

/**
 * Evaluates nominee quorum votes on a claim submission.
 * When approved votes with released cryptographic shares reach K, enters VETO_COOLING_WINDOW.
 */
export function evaluateClaimQuorum(
  policy: ReleasePolicyRecord,
  claim: ClaimSubmission,
  votes: NomineeVote[],
  verifiedAssignedNomineesCount: number,
  ownerName: string,
  ownerEmail: string,
  ownerPhone: string,
  nowMs: number
): {
  requiredK: number;
  approvedCount: number;
  rejectedCount: number;
  quorumReached: boolean;
  updatedPolicy: ReleasePolicyRecord;
  updatedClaim: ClaimSubmission;
  notifications: NotificationMessage[];
  auditEvents: EscalationStepResult['auditEvents'];
} {
  const requiredK = calculateRequiredQuorum(
    verifiedAssignedNomineesCount,
    policy.quorumType,
    policy.quorumPercent,
    policy.customThresholdCount
  );

  const claimVotes = votes.filter((v) => v.claimId === claim.id);
  const approvedVotes = claimVotes.filter(
    (v) => v.decision === 'APPROVE' && Object.keys(v.submittedDecryptedSharesByItem).length > 0
  );
  const rejectedVotes = claimVotes.filter((v) => v.decision === 'REJECT');

  const approvedCount = approvedVotes.length;
  const rejectedCount = rejectedVotes.length;
  const quorumReached = requiredK > 0 && approvedCount >= requiredK;

  const notifications: NotificationMessage[] = [];
  const auditEvents: EscalationStepResult['auditEvents'] = [];

  if (quorumReached && policy.state !== 'VETO_COOLING_WINDOW' && policy.state !== 'RELEASED') {
    const vetoEndsAt = nowMs + policy.vetoWindowDays * MS_PER_DAY;
    const updatedPolicy: ReleasePolicyRecord = {
      ...policy,
      state: 'VETO_COOLING_WINDOW',
      stateChangedAt: nowMs,
      updatedAt: nowMs,
    };
    const updatedClaim: ClaimSubmission = {
      ...claim,
      status: 'VETO_COOLING',
      vetoEndsAt,
      updatedAt: nowMs,
    };

    notifications.push({
      id: makeId('notif', `${policy.id}_veto_start`),
      policyId: policy.id,
      recipientName: ownerName,
      recipientAddress: `${ownerEmail} · ${ownerPhone}`,
      channels: ['EMAIL', 'SMS', 'WHATSAPP', 'IN_APP'],
      severity: 'VETO',
      subject: `URGENT VETO NOTICE — Quorum (${approvedCount}/${requiredK}) Reached on "${policy.name}"`,
      body: `Nominees approved a claim on "${policy.name}". You have ${policy.vetoWindowDays} days to click "I Am Alive — Veto & Reset All Alerts" to cancel release and revoke this claim.`,
      sentAt: nowMs,
    });

    auditEvents.push({
      actor: 'Quorum Consensus Engine',
      actorRole: 'SYSTEM',
      action: 'QUORUM_REACHED_VETO_WINDOW_STARTED',
      details: `Quorum met (${approvedCount} of ${requiredK} shares submitted) for "${policy.name}". Enforcing ${policy.vetoWindowDays}-day Owner Veto Cooling-Off Window.`,
      timestamp: nowMs,
    });

    return {
      requiredK,
      approvedCount,
      rejectedCount,
      quorumReached: true,
      updatedPolicy,
      updatedClaim,
      notifications,
      auditEvents,
    };
  }

  return {
    requiredK,
    approvedCount,
    rejectedCount,
    quorumReached,
    updatedPolicy: policy,
    updatedClaim: claim,
    notifications,
    auditEvents,
  };
}

/**
 * Owner Check-In / "I Am Alive — Veto & Reset All Alerts" emergency safeguard.
 * Immediately resets escalating/cooling/triggered policies to ACTIVE and invalidates active claims.
 */
export type OwnerCheckInTrigger = 'MANUAL_CHECK_IN' | 'AUTO_LOGIN' | 'EMERGENCY_VETO';

export function applyOwnerVetoOrCheckIn(
  policies: ReleasePolicyRecord[],
  claims: ClaimSubmission[],
  nominees: NomineeRecord[],
  ownerName: string,
  nowMs: number,
  isEmergencyVeto: boolean,
  trigger?: OwnerCheckInTrigger
): {
  updatedPolicies: ReleasePolicyRecord[];
  updatedClaims: ClaimSubmission[];
  notifications: NotificationMessage[];
  auditEvents: EscalationStepResult['auditEvents'];
  revokedClaimsCount: number;
  resetPoliciesCount: number;
} {
  const effectiveTrigger: OwnerCheckInTrigger =
    trigger ?? (isEmergencyVeto ? 'EMERGENCY_VETO' : 'MANUAL_CHECK_IN');
  const notifications: NotificationMessage[] = [];
  const auditEvents: EscalationStepResult['auditEvents'] = [];
  let revokedClaimsCount = 0;
  let resetPoliciesCount = 0;

  const revocablePolicyIds = new Set<string>();

  const updatedPolicies = policies.map((policy) => {
    if (policy.state === 'RELEASED') {
      return policy;
    }
    const wasEscalating = policy.state !== 'ACTIVE';
    if (wasEscalating) {
      resetPoliciesCount++;
      revocablePolicyIds.add(policy.id);
    }
    return {
      ...policy,
      state: 'ACTIVE' as PolicyState,
      stateChangedAt: nowMs,
      alertsSentCount: 0,
      updatedAt: nowMs,
    };
  });

  const updatedClaims = claims.map((claim) => {
    if (
      revocablePolicyIds.has(claim.policyId) &&
      (claim.status === 'PENDING_QUORUM' || claim.status === 'VETO_COOLING')
    ) {
      revokedClaimsCount++;
      return {
        ...claim,
        status: 'VETOED_REVOKED' as const,
        vetoEndsAt: null,
        updatedAt: nowMs,
      };
    }
    return claim;
  });

  if (isEmergencyVeto || revokedClaimsCount > 0 || resetPoliciesCount > 0) {
    const affectedNominees = nominees.filter((n) =>
      policies.some((p) => revocablePolicyIds.has(p.id) && p.assignedNomineeIds.includes(n.id))
    );
    for (const nom of affectedNominees) {
      notifications.push({
        id: makeId('notif', `veto_${nom.id}`),
        recipientName: nom.name,
        recipientAddress: nom.email,
        channels: ['EMAIL', 'IN_APP'],
        severity: 'VETO',
        subject: `[Security Alert] Owner Veto Override Executed by ${ownerName}`,
        body:
          effectiveTrigger === 'AUTO_LOGIN'
            ? `${ownerName} unlocked their vault, triggering an automatic authenticated check-in and veto override. All active alerts and pending claims (${revokedClaimsCount}) have been immediately invalidated.`
            : `${ownerName} authenticated an "I Am Alive" check-in and veto override. All active alerts and pending claims (${revokedClaimsCount}) have been immediately invalidated.`,
        sentAt: nowMs,
      });
    }

    auditEvents.push({
      actor: ownerName,
      actorRole: 'OWNER',
      action:
        effectiveTrigger === 'AUTO_LOGIN'
          ? 'OWNER_LOGIN_AUTO_VETO'
          : isEmergencyVeto
          ? 'OWNER_VETO_OVERRIDE'
          : 'OWNER_HEARTBEAT_CHECK_IN',
      details:
        effectiveTrigger === 'AUTO_LOGIN'
          ? `Automatic owner check-in on vault login. Reset ${resetPoliciesCount} escalating policy(ies) to ACTIVE and revoked ${revokedClaimsCount} active claim(s).`
          : `Authenticated owner check-in recorded. Reset ${resetPoliciesCount} escalating policy(ies) to ACTIVE and revoked ${revokedClaimsCount} active claim(s).`,
      timestamp: nowMs,
    });
  } else {
    auditEvents.push({
      actor: ownerName,
      actorRole: 'OWNER',
      action:
        effectiveTrigger === 'AUTO_LOGIN'
          ? 'OWNER_LOGIN_AUTO_CHECK_IN'
          : 'OWNER_HEARTBEAT_CHECK_IN',
      details:
        effectiveTrigger === 'AUTO_LOGIN'
          ? 'Automatic owner check-in recorded on vault login; inactivity timers refreshed.'
          : 'Owner heartbeat liveness check-in recorded; inactivity timers refreshed.',
      timestamp: nowMs,
    });
  }

  return {
    updatedPolicies,
    updatedClaims,
    notifications,
    auditEvents,
    revokedClaimsCount,
    resetPoliciesCount,
  };
}

/**
 * Checks whether a policy's verified nominee pool is still sufficient to satisfy quorum K.
 */
export function computeNomineePoolHealth(
  policy: ReleasePolicyRecord,
  nominees: NomineeRecord[]
): {
  assignedCount: number;
  verifiedCount: number;
  unreachableCount: number;
  pendingCount: number;
  requiredK: number;
  isHealthy: boolean;
  warningMessage: string | null;
} {
  const assigned = nominees.filter((n) => policy.assignedNomineeIds.includes(n.id));
  const verified = assigned.filter((n) => n.status === 'VERIFIED' && Boolean(n.publicKeyB64));
  const unreachable = assigned.filter((n) => n.status === 'UNREACHABLE');
  const pending = assigned.filter((n) => n.status === 'PENDING_KEY');

  const requiredK = calculateRequiredQuorum(
    assigned.length,
    policy.quorumType,
    policy.quorumPercent,
    policy.customThresholdCount
  );

  const isHealthy = assigned.length > 0 && verified.length >= requiredK;
  let warningMessage: string | null = null;
  if (assigned.length === 0) {
    warningMessage = 'No nominees assigned to this policy.';
  } else if (verified.length < requiredK) {
    warningMessage = `Only ${verified.length} verified nominee(s) available, below required quorum of ${requiredK} (${unreachable.length} unreachable, ${pending.length} pending key setup).`;
  }

  return {
    assignedCount: assigned.length,
    verifiedCount: verified.length,
    unreachableCount: unreachable.length,
    pendingCount: pending.length,
    requiredK,
    isHealthy,
    warningMessage,
  };
}

/**
 * Enforces per-item conditional routing rules for a specific nominee after policy release.
 */
export function getAuthorizedRulesForNominee(
  policy: ReleasePolicyRecord,
  rules: PolicyItemRule[],
  nomineeId: string
): PolicyItemRule[] {
  if (policy.state !== 'RELEASED') return [];
  if (!policy.assignedNomineeIds.includes(nomineeId)) return [];

  return rules.filter((rule) => {
    if (rule.policyId !== policy.id) return false;
    if (rule.recipientMode === 'ALL_NOMINEES') return true;
    if (rule.recipientMode === 'SPECIFIC_NOMINEES') {
      return rule.targetNomineeIds.includes(nomineeId);
    }
    return false;
  });
}

export function getPublicRevealRules(
  policies: ReleasePolicyRecord[],
  rules: PolicyItemRule[]
): Array<{ policy: ReleasePolicyRecord; rule: PolicyItemRule }> {
  const releasedIds = new Set(policies.filter((p) => p.state === 'RELEASED').map((p) => p.id));
  const policyById = new Map(policies.map((p) => [p.id, p]));
  return rules
    .filter((r) => r.recipientMode === 'PUBLIC_ONE_TIME_LINK' && releasedIds.has(r.policyId))
    .map((rule) => ({ policy: policyById.get(rule.policyId)!, rule }));
}
