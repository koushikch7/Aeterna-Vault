import { computeAuditIntegrityHash, constantTimeEqual } from './vaultCrypto.ts';
import type {
  AuditLogEntry,
  NomineeRecord,
  ReleasePolicyRecord,
  UserProfile,
} from '../types/vault.ts';
import { AETERNA_PROVENANCE } from '../config/provenance.ts';

export const AUDIT_GENESIS_HASH = 'GENESIS_00000000';

export interface AuditChainVerificationResult {
  valid: boolean;
  totalChecked: number;
  verifiedCount: number;
  headHash: string | null;
  brokenEntryId: string | null;
  brokenChronologicalIndex: number | null;
}

/**
 * Cryptographically verifies an entire SHA-256 hash-chained audit ledger
 * (stored newest-first in state) from genesis to the current head entry.
 * Returns exact tamper location if any record or timestamp was modified.
 */
export async function verifyAuditChain(
  auditLogsNewestFirst: AuditLogEntry[]
): Promise<AuditChainVerificationResult> {
  if (auditLogsNewestFirst.length === 0) {
    return {
      valid: true,
      totalChecked: 0,
      verifiedCount: 0,
      headHash: null,
      brokenEntryId: null,
      brokenChronologicalIndex: null,
    };
  }

  let prevHash = AUDIT_GENESIS_HASH;
  let verifiedCount = 0;

  // Iterate oldest -> newest (reverse of newest-first UI order)
  for (let i = auditLogsNewestFirst.length - 1; i >= 0; i--) {
    const entry = auditLogsNewestFirst[i];
    const expectedHash = await computeAuditIntegrityHash(
      prevHash,
      entry.actor,
      entry.action,
      entry.details,
      entry.timestamp
    );

    if (!constantTimeEqual(expectedHash, entry.integrityHash)) {
      return {
        valid: false,
        totalChecked: auditLogsNewestFirst.length,
        verifiedCount,
        headHash: auditLogsNewestFirst[0]?.integrityHash ?? null,
        brokenEntryId: entry.id,
        brokenChronologicalIndex: verifiedCount,
      };
    }

    prevHash = entry.integrityHash;
    verifiedCount += 1;
  }

  return {
    valid: true,
    totalChecked: auditLogsNewestFirst.length,
    verifiedCount,
    headHash: auditLogsNewestFirst[0]?.integrityHash ?? null,
    brokenEntryId: null,
    brokenChronologicalIndex: null,
  };
}

/**
 * Generates a printable, ZERO-SECRET Family Emergency Custody Briefing.
 * Contains NO passwords, NO master passphrases, NO private keys, and NO vault plaintext—
 * only policy schedules, nominee public fingerprints, and calm step-by-step instructions
 * designed to be printed and stored alongside a physical will.
 */
export function generateFamilyCustodyBriefing(params: {
  user: UserProfile;
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  vaultItemsCount: number;
  ledgerHeadHash: string | null;
  generatedAtMs: number;
}): string {
  const { user, nominees, policies, vaultItemsCount, ledgerHeadHash, generatedAtMs } = params;
  const generatedIso = new Date(generatedAtMs).toISOString().slice(0, 10);

  const lines: string[] = [
    '========================================================================',
    '  AETERNA VAULT — ZERO-SECRET FAMILY EMERGENCY CUSTODY BRIEFING',
    '========================================================================',
    '',
    `Generated:          ${generatedIso}`,
    `Vault Owner:        ${user.fullName} (${user.email})`,
    `Encrypted Records:  ${vaultItemsCount} client-side AES-256-GCM records`,
    `Audit Head Hash:    ${ledgerHeadHash ?? 'GENESIS'}`,
    '',
    'IMPORTANT PRIVACY NOTICE:',
    'This document contains ZERO passwords, ZERO passphrases, and ZERO decrypted',
    'vault secrets. It is safe to print and keep with your physical estate folder.',
    '',
    '------------------------------------------------------------------------',
    '1. DESIGNATED TRUSTED NOMINEES (CUSTODIANS)',
    '------------------------------------------------------------------------',
  ];

  if (nominees.length === 0) {
    lines.push('  No nominees configured yet.');
  } else {
    for (const nom of nominees) {
      lines.push(
        `  - ${nom.name} (${nom.relationship || 'Custodian'}) — ${nom.email}`,
        `    Status: ${nom.status} | RSA-OAEP Fingerprint: ${nom.publicKeyFingerprint ?? 'Pending Key Setup'}`
      );
    }
  }

  lines.push(
    '',
    '------------------------------------------------------------------------',
    '2. ACTIVE RELEASE POLICIES & VETO SAFEGUARDS',
    '------------------------------------------------------------------------'
  );

  if (policies.length === 0) {
    lines.push('  No release policies configured yet.');
  } else {
    for (const pol of policies) {
      const quorumLabel =
        pol.quorumType === 'ALL'
          ? '100% unanimous approval'
          : pol.quorumType === 'PERCENTAGE'
          ? `${pol.quorumPercent}% nominee quorum`
          : `${pol.customThresholdCount} nominee approvals`;
      lines.push(
        `  - ${pol.name}`,
        `    Inactivity Window: ${pol.inactivityDays} days | Reminder Spacing: ${pol.alertIntervalDays} days`,
        `    Approval Quorum:   ${quorumLabel} | Owner Veto Cooling-Off: ${pol.vetoWindowDays} days`,
        `    Proof Required:    ${pol.requireProofDoc ? 'Yes (official legal/medical certificate)' : 'Optional'}`
      );
    }
  }

  lines.push(
    '',
    '------------------------------------------------------------------------',
    '3. STEP-BY-STEP INSTRUCTIONS FOR LOVED ONES & EXECUTORS',
    '------------------------------------------------------------------------',
    '  1. Wait for the official Aeterna Vault Nominee Trigger notification (sent',
    '     only after the owner misses all three private check-in reminders).',
    '  2. Gather your saved Aeterna Nominee Recovery Keyfile and your personal',
    '     recovery passphrase created during onboarding.',
    '  3. Open Aeterna Vault -> Claim Portal, upload official verification proof',
    '     (such as a death or incapacitation certificate), and sign the attestation.',
    '  4. Once the required quorum of nominees approves and unwraps their shared',
    '     key pieces, the final Owner Veto grace window runs before release.',
    '  5. After release, only items specifically routed to you will unlock locally',
    '     inside your browser.',
    '',
    '------------------------------------------------------------------------',
    `${AETERNA_PROVENANCE.productName} v${AETERNA_PROVENANCE.version} — ${AETERNA_PROVENANCE.licenseName}`,
    `Copyright (c) ${AETERNA_PROVENANCE.copyrightYear} ${AETERNA_PROVENANCE.authorName} (${AETERNA_PROVENANCE.authorEmail})`,
    '========================================================================',
    ''
  );

  return lines.join('\n');
}
