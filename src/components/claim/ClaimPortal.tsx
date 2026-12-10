import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  Flame,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Upload,
} from 'lucide-react';
import { combineHexShares } from '../../crypto/shamirService';
import {
  bytesToHex,
  decryptBytesWithKey,
  decryptNomineePrivateKey,
  decryptText,
  NOMINEE_BACKUP_PBKDF2_ITERATIONS,
  sha256Hex,
  unwrapShareForNominee,
} from '../../crypto/vaultCrypto';
import {
  calculateRequiredQuorum,
  computePolicyTiming,
  getAuthorizedRulesForNominee,
  getPublicRevealRules,
} from '../../engine/escalationEngine';
import { vaultRepository } from '../../store/repository';
import type {
  ActivePersona,
  ClaimSubmission,
  NomineeKeyShare,
  NomineeRecord,
  NomineeRecoveryKeyfile,
  NomineeVote,
  PolicyItemRule,
  ProofCategory,
  ProofExtractedMeta,
  ReleasePolicyRecord,
  UserProfile,
  VaultItemPayload,
  VaultItemRecord,
} from '../../types/vault';
import {
  formatBytes,
  formatDateTime,
  formatShortDate,
  getItemTypeLabel,
  getPolicyStateMeta,
} from '../../utils/formatters';
import {
  EASE_OUT_EXPO,
  EscalationTimelineTrack,
  MonogramAvatar,
  QuorumProgressMeter,
} from '../visuals/VaultInfographics';

interface ClaimPortalProps {
  user: UserProfile;
  activePersona: ActivePersona;
  policies: ReleasePolicyRecord[];
  policyRules: PolicyItemRule[];
  vaultItems: VaultItemRecord[];
  nominees: NomineeRecord[];
  nomineeKeyShares: NomineeKeyShare[];
  claims: ClaimSubmission[];
  votes: NomineeVote[];
  nowMs: number;
  onOwnerVetoOverride: () => void;
  onInitiateClaim: (params: {
    policyId: string;
    nomineeId: string;
    proofFileName: string;
    proofMimeType: string;
    proofDocHash: string;
    proofCategory: ProofCategory;
    ocrExtractedMeta: ProofExtractedMeta;
    legalAttestationStatement: string;
  }) => Promise<void>;
  onCastNomineeVote: (params: {
    claimId: string;
    policyId: string;
    nomineeId: string;
    decision: 'APPROVE' | 'REJECT';
    submittedDecryptedSharesByItem: Record<string, string>;
    comment: string;
  }) => Promise<void>;
  onBurnPublicConfession: (ruleId: string, vaultItemId: string) => Promise<void>;
  onSwitchToNominee: (nomineeId: string) => void;
  onSwitchToPublicViewer: () => void;
}

interface ReconstructedLegacyItem {
  record: VaultItemRecord;
  rule: PolicyItemRule;
  title: string;
  payload: VaultItemPayload;
  decryptedFileUrl?: string;
}

export function ClaimPortal({
  user,
  activePersona,
  policies,
  policyRules,
  vaultItems,
  nominees,
  nomineeKeyShares,
  claims,
  votes,
  nowMs,
  onOwnerVetoOverride,
  onInitiateClaim,
  onCastNomineeVote,
  onBurnPublicConfession,
  onSwitchToNominee,
  onSwitchToPublicViewer,
}: ClaimPortalProps) {
  // Proof initiation form state
  const [proofPolicyId, setProofPolicyId] = useState<string | null>(null);
  const [proofCategory, setProofCategory] = useState<ProofCategory>('DEATH_CERTIFICATE');
  const [proofFileInfo, setProofFileInfo] = useState<{
    fileName: string;
    mimeType: string;
    hash: string;
    sizeBytes: number;
  } | null>(null);
  const [attestationChecked, setAttestationChecked] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);

  // Nominee vote / key unlock state
  const [votePassphrases, setVotePassphrases] = useState<Record<string, string>>({});
  const [voteComments, setVoteComments] = useState<Record<string, string>>({});
  const [loadedKeyfiles, setLoadedKeyfiles] = useState<Record<string, NomineeRecoveryKeyfile>>({});
  const [voteBusyId, setVoteBusyId] = useState<string | null>(null);
  const [voteErrors, setVoteErrors] = useState<Record<string, string>>({});

  // Reconstructed legacy inbox items (decrypted post-release via Shamir combine)
  const [reconstructedItems, setReconstructedItems] = useState<Record<string, ReconstructedLegacyItem[]>>({});
  const [reconstructError, setReconstructError] = useState<string | null>(null);

  // Public confession decrypted map
  const [revealedPublicMap, setRevealedPublicMap] = useState<
    Record<string, { title: string; headline: string; body: string; burned: boolean }>
  >({});

  const activeNominee =
    activePersona.kind === 'NOMINEE'
      ? nominees.find((n) => n.id === activePersona.nomineeId) ?? null
      : null;

  // Automatically reconstruct authorized vault items for a Nominee once a policy is RELEASED
  useEffect(() => {
    if (activePersona.kind !== 'NOMINEE' || !activeNominee) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    async function reconstructAuthorizedInbox() {
      setReconstructError(null);
      const resultMap: Record<string, ReconstructedLegacyItem[]> = {};

      const releasedPolicies = policies.filter(
        (p) => p.state === 'RELEASED' && p.assignedNomineeIds.includes(activeNominee!.id)
      );

      for (const policy of releasedPolicies) {
        const claim = claims.find((c) => c.policyId === policy.id && c.status === 'RELEASED');
        if (!claim) continue;
        const approveVotes = votes.filter(
          (v) => v.claimId === claim.id && v.decision === 'APPROVE'
        );
        const authorizedRules = getAuthorizedRulesForNominee(policy, policyRules, activeNominee!.id);
        const itemsForPolicy: ReconstructedLegacyItem[] = [];

        for (const rule of authorizedRules) {
          const itemRecord = vaultItems.find((i) => i.id === rule.vaultItemId);
          if (!itemRecord || itemRecord.destroyedAfterRead) continue;

          const itemSharesHex = approveVotes
            .map((v) => v.submittedDecryptedSharesByItem[itemRecord.id])
            .filter(Boolean);

          if (itemSharesHex.length === 0) continue;

          try {
            const reconstructedDek = await combineHexShares(itemSharesHex);
            const [title, payloadJson] = await Promise.all([
              decryptText(itemRecord.encryptedTitleB64, itemRecord.titleIvB64, reconstructedDek),
              decryptText(itemRecord.encryptedPayloadB64, itemRecord.payloadIvB64, reconstructedDek),
            ]);
            const payload = JSON.parse(payloadJson) as VaultItemPayload;

            let decryptedFileUrl: string | undefined;
            if (itemRecord.fileMeta) {
              const encBlob = await vaultRepository.loadEncryptedBlob(itemRecord.fileMeta.blobId);
              if (encBlob) {
                const plainBytes = await decryptBytesWithKey(
                  encBlob,
                  itemRecord.fileMeta.fileIvB64,
                  reconstructedDek
                );
                const ab = new Uint8Array(plainBytes).buffer;
                const safeMime =
                  itemRecord.fileMeta.mimeType === 'application/pdf' ||
                  ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(
                    itemRecord.fileMeta.mimeType
                  )
                    ? itemRecord.fileMeta.mimeType
                    : 'application/octet-stream';
                decryptedFileUrl = URL.createObjectURL(
                  new Blob([ab], { type: safeMime })
                );
                createdUrls.push(decryptedFileUrl);
              }
            }

            itemsForPolicy.push({
              record: itemRecord,
              rule,
              title,
              payload,
              decryptedFileUrl,
            });
          } catch (err) {
            if (!cancelled) {
              setReconstructError(
                err instanceof Error
                  ? `Shamir reconstruction error: ${err.message}`
                  : 'Unable to reconstruct DEK from submitted shares.'
              );
            }
          }
        }
        resultMap[policy.id] = itemsForPolicy;
      }

      if (!cancelled) {
        setReconstructedItems(resultMap);
      }
    }

    reconstructAuthorizedInbox();
    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activePersona, activeNominee, policies, policyRules, vaultItems, claims, votes]);

  const handleProofFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setProofError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = await sha256Hex(bytes);
    setProofFileInfo({
      fileName: file.name,
      mimeType: file.type || 'application/pdf',
      hash,
      sizeBytes: bytes.byteLength,
    });
  };

  const attachSampleCertificate = async () => {
    setProofError(null);
    const sampleContent = new TextEncoder().encode(
      `CERTIFIED RECORD OF UNAVAILABILITY\nSubject: ${user.fullName}\nCertificate Ref: CA-MARIN-2026-88412\nIssued: ${formatShortDate(nowMs)}\nCategory: ${proofCategory}\n`
    );
    const hash = await sha256Hex(sampleContent);
    setProofFileInfo({
      fileName:
        proofCategory === 'DEATH_CERTIFICATE'
          ? 'Marin_County_Death_Certificate_88412.pdf'
          : proofCategory === 'INCAPACITATION_CERTIFICATE'
          ? 'UCSF_Hospital_Incapacitation_Order_409.pdf'
          : 'Superior_Court_Absence_Order_2026.pdf',
      mimeType: 'application/pdf',
      hash,
      sizeBytes: sampleContent.byteLength,
    });
  };

  const handleProofSubmit = async (e: React.FormEvent, policy: ReleasePolicyRecord) => {
    e.preventDefault();
    if (!activeNominee) return;
    setProofError(null);
    if (policy.requireProofDoc && !proofFileInfo) {
      setProofError('Upload a supporting proof document or attach the sample certificate.');
      return;
    }
    if (!attestationChecked) {
      setProofError('You must sign the legal attestation statement to open quorum voting.');
      return;
    }

    const fileInfo = proofFileInfo ?? {
      fileName: 'Attestation_Only_No_Attachment.txt',
      mimeType: 'text/plain',
      hash: await sha256Hex(`NO_DOC_${policy.id}_${nowMs}`),
      sizeBytes: 0,
    };

    const meta: ProofExtractedMeta = {
      documentType:
        proofCategory === 'DEATH_CERTIFICATE'
          ? 'Certified Death Certificate'
          : proofCategory === 'INCAPACITATION_CERTIFICATE'
          ? 'Clinical Incapacitation Certificate'
          : 'Court Order of Legal Absence',
      issuingAuthority:
        proofCategory === 'DEATH_CERTIFICATE'
          ? 'County Vital Records Registry'
          : proofCategory === 'INCAPACITATION_CERTIFICATE'
          ? 'Attending Hospital Chief of Staff'
          : 'Superior Court Probate Division',
      referenceNumber: `VR-${fileInfo.hash.slice(0, 8).toUpperCase()}`,
      issuedDate: formatShortDate(nowMs),
      subjectName: user.fullName,
      fileSizeBytes: fileInfo.sizeBytes,
    };

    setProofBusy(true);
    try {
      await onInitiateClaim({
        policyId: policy.id,
        nomineeId: activeNominee.id,
        proofFileName: fileInfo.fileName,
        proofMimeType: fileInfo.mimeType,
        proofDocHash: fileInfo.hash,
        proofCategory,
        ocrExtractedMeta: meta,
        legalAttestationStatement: `I, ${activeNominee.name}, attest under penalty of perjury that ${user.fullName} is unavailable and that the submitted proof (SHA-256 ${fileInfo.hash.slice(0, 16)}…) is authentic.`,
      });
      setProofPolicyId(null);
      setProofFileInfo(null);
      setAttestationChecked(false);
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'Failed to initiate claim.');
    } finally {
      setProofBusy(false);
    }
  };

  const handleKeyfileUpload = async (
    claimId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as NomineeRecoveryKeyfile;
      if (parsed.format !== 'AETERNA_NOMINEE_KEYFILE_V1') {
        throw new Error('Unrecognized keyfile format.');
      }
      setLoadedKeyfiles((prev) => ({ ...prev, [claimId]: parsed }));
      setVoteErrors((prev) => ({ ...prev, [claimId]: '' }));
    } catch (err) {
      setVoteErrors((prev) => ({
        ...prev,
        [claimId]: err instanceof Error ? err.message : 'Invalid keyfile JSON.',
      }));
    }
  };

  const handleCastVote = async (
    policy: ReleasePolicyRecord,
    claim: ClaimSubmission,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    if (!activeNominee) return;
    setVoteErrors((prev) => ({ ...prev, [claim.id]: '' }));

    if (decision === 'REJECT') {
      setVoteBusyId(claim.id);
      try {
        await onCastNomineeVote({
          claimId: claim.id,
          policyId: policy.id,
          nomineeId: activeNominee.id,
          decision: 'REJECT',
          submittedDecryptedSharesByItem: {},
          comment: voteComments[claim.id]?.trim() || 'Claim disputed / proof rejected.',
        });
      } finally {
        setVoteBusyId(null);
      }
      return;
    }

    const passphrase = votePassphrases[claim.id] ?? '';
    if (!passphrase.trim()) {
      setVoteErrors((prev) => ({
        ...prev,
        [claim.id]: 'Enter your nominee recovery passphrase to unwrap your RSA-OAEP Shamir shares.',
      }));
      return;
    }

    const keyfile = loadedKeyfiles[claim.id];
    const encBackup = keyfile?.encryptedPrivateKeyBackup ?? activeNominee.encryptedPrivateKeyBackup;
    const backupIv = keyfile?.privateKeyBackupIvB64 ?? activeNominee.privateKeyBackupIvB64;
    const backupSalt = keyfile?.privateKeyBackupSaltB64 ?? activeNominee.privateKeyBackupSaltB64;
    const iterations =
      keyfile?.pbkdf2Iterations ??
      (activeNominee.demoPassphraseHint ? 60_000 : NOMINEE_BACKUP_PBKDF2_ITERATIONS);

    if (!encBackup || !backupIv || !backupSalt) {
      setVoteErrors((prev) => ({
        ...prev,
        [claim.id]: 'No encrypted private key backup found for this nominee.',
      }));
      return;
    }

    setVoteBusyId(claim.id);
    try {
      const privateKeyPkcs8 = await decryptNomineePrivateKey(
        encBackup,
        backupIv,
        backupSalt,
        passphrase,
        iterations
      );

      const myWrappedShares = nomineeKeyShares.filter(
        (s) => s.policyId === policy.id && s.nomineeId === activeNominee.id
      );

      if (myWrappedShares.length === 0) {
        throw new Error('No Shamir shares assigned to this nominee for this policy.');
      }

      const decryptedSharesMap: Record<string, string> = {};
      for (const shareRec of myWrappedShares) {
        const plainShareBytes = await unwrapShareForNominee(
          shareRec.encryptedShareHex,
          privateKeyPkcs8
        );
        decryptedSharesMap[shareRec.vaultItemId] = bytesToHex(plainShareBytes);
      }

      await onCastNomineeVote({
        claimId: claim.id,
        policyId: policy.id,
        nomineeId: activeNominee.id,
        decision: 'APPROVE',
        submittedDecryptedSharesByItem: decryptedSharesMap,
        comment:
          voteComments[claim.id]?.trim() ||
          `Verified proof ${claim.ocrExtractedMeta.referenceNumber} and released RSA-unwrapped Shamir shares.`,
      });
    } catch (err) {
      setVoteErrors((prev) => ({
        ...prev,
        [claim.id]: err instanceof Error ? err.message : 'Unable to unwrap cryptographic shares.',
      }));
    } finally {
      setVoteBusyId(null);
    }
  };

  const handleRevealPublicConfession = async (
    policy: ReleasePolicyRecord,
    rule: PolicyItemRule
  ) => {
    const itemRecord = vaultItems.find((i) => i.id === rule.vaultItemId);
    const claim = claims.find((c) => c.policyId === policy.id && c.status === 'RELEASED');
    if (!itemRecord || !claim || itemRecord.destroyedAfterRead || rule.burnedAt) return;

    const approveVotes = votes.filter(
      (v) => v.claimId === claim.id && v.decision === 'APPROVE'
    );
    const itemSharesHex = approveVotes
      .map((v) => v.submittedDecryptedSharesByItem[itemRecord.id])
      .filter(Boolean);

    const dek = await combineHexShares(itemSharesHex);
    const [title, payloadJson] = await Promise.all([
      decryptText(itemRecord.encryptedTitleB64, itemRecord.titleIvB64, dek),
      decryptText(itemRecord.encryptedPayloadB64, itemRecord.payloadIvB64, dek),
    ]);
    const payload = JSON.parse(payloadJson) as VaultItemPayload;

    setRevealedPublicMap((prev) => ({
      ...prev,
      [rule.id]: {
        title,
        headline: payload.confessionTitle || title,
        body: payload.confessionBody || payload.markdownBody || payload.summary,
        burned: false,
      },
    }));
  };

  // =========================================================================
  // PUBLIC ONE-TIME CONFESSION VIEWER PERSONA
  // =========================================================================
  if (activePersona.kind === 'PUBLIC_VIEWER') {
    const publicReleases = getPublicRevealRules(policies, policyRules);

    return (
      <div className="space-y-8">
        <div className="border-b border-slate-200 pb-6 space-y-1">
          <p className="text-xs text-blue-700 font-mono font-medium">
            Unauthenticated External Broadcast
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Public One-Time Confession Portal
          </h1>
          <p className="text-sm text-slate-600">
            Confessions configured for Public Broadcast appear here only after custodian quorum approval and Owner Veto Cooling-Off completion.
          </p>
        </div>

        {publicReleases.length === 0 ? (
          <div className="border border-slate-200 bg-slate-50/60 rounded-lg p-12 text-center space-y-3">
            <Lock className="w-7 h-7 text-slate-400 mx-auto" />
            <h2 className="text-base font-semibold text-slate-900">
              No Public Confessions Released Yet
            </h2>
            <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
              Use the Escalation Time-Machine Drawer below to advance past Alerts 1–4, reach custodian quorum, and complete the Owner Veto Cooling-Off Window to unlock public broadcast capsules.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {publicReleases.map(({ policy, rule }) => {
              const itemRecord = vaultItems.find((i) => i.id === rule.vaultItemId);
              const isBurned = Boolean(rule.burnedAt || itemRecord?.destroyedAfterRead);
              const revealed = revealedPublicMap[rule.id];

              return (
                <article
                  key={rule.id}
                  className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
                    <div>
                      <p className="text-xs font-mono font-semibold text-blue-700">
                        /reveal/{rule.publicRevealSlug}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Released under &ldquo;{policy.name}&rdquo; ·{' '}
                        {rule.burnAfterRead ? 'Burn After First Read Enabled' : 'Persistent Public Link'}
                      </p>
                    </div>
                  </div>

                  {isBurned ? (
                    <div className="border border-red-200 bg-red-50 rounded-md p-6 text-center space-y-2">
                      <Flame className="w-6 h-6 text-red-600 mx-auto" />
                      <h2 className="text-base font-semibold text-red-900">
                        Destroyed After First Read
                      </h2>
                      <p className="text-xs text-red-800/90 max-w-md mx-auto">
                        This one-time confession was opened and its ciphertext was permanently purged on{' '}
                        {rule.burnedAt ? formatDateTime(rule.burnedAt) : 'completion'}. No copy remains.
                      </p>
                    </div>
                  ) : revealed ? (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                      className="space-y-5"
                    >
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-6 space-y-4">
                        <p className="text-xs text-emerald-700 font-mono font-medium">
                          Decrypted via Shamir GF(2⁸) Quorum Reconstruction
                        </p>
                        <h2 className="text-xl font-semibold text-slate-950">{revealed.headline}</h2>
                        <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {revealed.body}
                        </p>
                      </div>
                      {rule.burnAfterRead && (
                        <div className="flex flex-wrap items-center justify-between gap-4 border border-amber-200 bg-amber-50 rounded-md p-4">
                          <p className="text-xs text-amber-950">
                            Burn-After-Reading Policy Active: Click below once finished reading to permanently shred the ciphertext.
                          </p>
                          <button
                            type="button"
                            onClick={async () => {
                              await onBurnPublicConfession(rule.id, rule.vaultItemId);
                              setRevealedPublicMap((prev) => {
                                const next = { ...prev };
                                delete next[rule.id];
                                return next;
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 cursor-pointer whitespace-nowrap"
                          >
                            <Flame className="w-3.5 h-3.5" />
                            Finish Reading &amp; Burn Permanently
                          </button>
                        </div>
                      )}
                    </motion.div>
                  ) : (
                    <div className="space-y-4 py-2">
                      <p className="text-sm text-slate-700 leading-relaxed">
                        A sealed confession from <strong>{user.fullName}</strong> has been unlocked by custodian consensus.
                        {rule.burnAfterRead
                          ? ' Opening this capsule reconstructs the AES-256-GCM key once and enables permanent destruction immediately after reading.'
                          : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRevealPublicConfession(policy, rule)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <Unlock className="w-4 h-4" />
                        Decrypt &amp; Open One-Time Confession
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // NOMINEE CLAIM & LEGACY INBOX VIEW
  // =========================================================================
  if (activePersona.kind === 'NOMINEE' && activeNominee) {
    const myPolicies = policies.filter((p) => p.assignedNomineeIds.includes(activeNominee.id));

    return (
      <div className="space-y-8">
        <div className="border-b border-slate-200 pb-6 space-y-1">
          <p className="text-xs font-medium text-blue-700">
            Custodian Session · {activeNominee.relationship} ({activeNominee.roleTag})
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Nominee Claim &amp; Legacy Portal — {activeNominee.name}
          </h1>
          <p className="text-sm text-slate-600">
            Verify owner unavailability, unwrap your RSA-OAEP Shamir key shares to cast quorum votes, and access authorized legacy records once released.
          </p>
        </div>

        {reconstructError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-4 py-3">
            {reconstructError}
          </p>
        )}

        {myPolicies.length === 0 ? (
          <div className="border border-slate-200 bg-slate-50/50 rounded-lg p-12 text-center">
            <p className="text-sm text-slate-600">
              {activeNominee.name} is not currently assigned to any release policies.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {myPolicies.map((policy) => {
              const stateMeta = getPolicyStateMeta(policy.state);
              const activeClaim = claims.find(
                (c) =>
                  c.policyId === policy.id &&
                  (c.status === 'PENDING_QUORUM' ||
                    c.status === 'VETO_COOLING' ||
                    c.status === 'RELEASED')
              );
              const verifiedAssignedCount = nominees.filter(
                (n) =>
                  policy.assignedNomineeIds.includes(n.id) &&
                  n.status === 'VERIFIED' &&
                  Boolean(n.publicKeyB64)
              ).length;
              const requiredK = calculateRequiredQuorum(
                verifiedAssignedCount,
                policy.quorumType,
                policy.quorumPercent,
                policy.customThresholdCount
              );
              const claimVotes = activeClaim
                ? votes.filter((v) => v.claimId === activeClaim.id)
                : [];
              const approveVotes = claimVotes.filter((v) => v.decision === 'APPROVE');
              const myVote = claimVotes.find((v) => v.nomineeId === activeNominee.id);
              const timing = computePolicyTiming(policy, user.lastCheckInAt, nowMs, activeClaim);
              const unlockedItems = reconstructedItems[policy.id] ?? [];
              const externalRules = policyRules.filter(
                (r) => r.policyId === policy.id && r.recipientMode === 'EXTERNAL_RECIPIENTS'
              );
              const publicRules = policyRules.filter(
                (r) => r.policyId === policy.id && r.recipientMode === 'PUBLIC_ONE_TIME_LINK'
              );

              return (
                <section
                  key={policy.id}
                  className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg p-6 space-y-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-950">{policy.name}</h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Quorum: {requiredK} of {verifiedAssignedCount} verified shares · Veto Window: {policy.vetoWindowDays}d
                      </p>
                    </div>
                    <span className={`text-xs font-mono font-semibold ${stateMeta.textColorClass}`}>
                      {stateMeta.label}
                    </span>
                  </div>

                  {/* Policy not yet triggered */}
                  {(policy.state === 'ACTIVE' ||
                    policy.state === 'ALERT_1_SENT' ||
                    policy.state === 'ALERT_2_SENT' ||
                    policy.state === 'ALERT_3_SENT') && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-4 text-xs text-slate-600 space-y-1">
                      <p className="text-slate-900 font-semibold">
                        Claim submission is locked until Alert 4 triggers.
                      </p>
                      <p>
                        Current policy state is <span className="font-mono font-medium text-slate-800">{policy.state}</span>. Advance the simulated clock in the Time-Machine Drawer below to test Alert 4 nominee activation.
                      </p>
                    </div>
                  )}

                  {/* NOMINEE_TRIGGERED -> Proof Upload & Attestation */}
                  {policy.state === 'NOMINEE_TRIGGERED' && (
                    <div className="space-y-4">
                      <div className="border border-red-200 bg-red-50 rounded-md p-4 text-xs text-red-950 space-y-1">
                        <p className="font-semibold text-red-900">Alert 4 Received — Action Required</p>
                        <p className="text-red-800">
                          {user.fullName} did not respond to Alerts 1–3. Submit unavailability proof and sign the legal attestation to open quorum voting for all assigned custodians.
                        </p>
                      </div>

                      {proofPolicyId !== policy.id ? (
                        <button
                          type="button"
                          onClick={() => {
                            setProofPolicyId(policy.id);
                            setProofError(null);
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <FileCheck2 className="w-4 h-4" />
                          Initiate Claim &amp; Upload Verification Proof
                        </button>
                      ) : (
                        <form
                          onSubmit={(e) => handleProofSubmit(e, policy)}
                          className="bg-slate-50 border border-slate-200 rounded-md p-5 space-y-4"
                        >
                          <h3 className="text-sm font-semibold text-slate-950">
                            Submit Supporting Proof &amp; Legal Attestation
                          </h3>

                          <div className="space-y-1.5">
                            <label htmlFor={`proof-cat-${policy.id}`} className="block text-xs font-medium text-slate-700">
                              Document Category
                            </label>
                            <select
                              id={`proof-cat-${policy.id}`}
                              value={proofCategory}
                              onChange={(e) => setProofCategory(e.target.value as ProofCategory)}
                              className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                            >
                              <option value="DEATH_CERTIFICATE">Certified Death Certificate</option>
                              <option value="INCAPACITATION_CERTIFICATE">Hospital Incapacitation Certificate</option>
                              <option value="LEGAL_ABSENCE_ORDER">Court Legal Absence Order</option>
                            </select>
                          </div>

                          <div className="space-y-2">
                            <span className="block text-xs font-medium text-slate-700">
                              Supporting Document (PDF / JPG / PNG)
                            </span>
                            <div className="flex flex-wrap items-center gap-3">
                              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 cursor-pointer">
                                <Upload className="w-3.5 h-3.5" />
                                Upload File
                                <input
                                  type="file"
                                  accept=".pdf,image/jpeg,image/png"
                                  onChange={handleProofFileUpload}
                                  className="sr-only"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={attachSampleCertificate}
                                className="px-3.5 py-2 text-xs font-medium rounded-md border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer"
                              >
                                Attach Sample Certified Certificate
                              </button>
                            </div>

                            {proofFileInfo && (
                              <div className="text-xs font-mono bg-white border border-slate-200 rounded p-3 space-y-1 text-slate-700">
                                <p>File: {proofFileInfo.fileName} ({formatBytes(proofFileInfo.sizeBytes)})</p>
                                <p className="text-emerald-700 break-all">
                                  SHA-256: {proofFileInfo.hash}
                                </p>
                              </div>
                            )}
                          </div>

                          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={attestationChecked}
                              onChange={(e) => setAttestationChecked(e.target.checked)}
                              className="mt-0.5 accent-slate-900"
                            />
                            <span>
                              I, <strong>{activeNominee.name}</strong>, legally attest under penalty of perjury that {user.fullName} is unavailable and this supporting documentation is genuine.
                            </span>
                          </label>

                          {proofError && <p className="text-xs text-red-700">{proofError}</p>}

                          <div className="flex items-center justify-end gap-3">
                            <button
                              type="button"
                              onClick={() => setProofPolicyId(null)}
                              className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={proofBusy}
                              className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              {proofBusy ? 'Hashing & Submitting...' : 'Submit Proof & Open Quorum Vote'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                  {/* CLAIM_UNDER_REVIEW or VETO_COOLING_WINDOW */}
                  {activeClaim &&
                    (policy.state === 'CLAIM_UNDER_REVIEW' ||
                      policy.state === 'VETO_COOLING_WINDOW') && (
                      <div className="space-y-5">
                        {/* Extracted Proof Metadata */}
                        <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              Submitted Evidence: {activeClaim.ocrExtractedMeta.documentType}
                            </span>
                            <span className="font-mono text-slate-600">
                              Ref {activeClaim.ocrExtractedMeta.referenceNumber}
                            </span>
                          </div>
                          <p className="text-slate-600 font-mono break-all">
                            File: {activeClaim.proofFileName} · SHA-256: {activeClaim.proofDocHash.slice(0, 32)}…
                          </p>
                          <p className="text-slate-600">
                            Authority: {activeClaim.ocrExtractedMeta.issuingAuthority} · Subject: {activeClaim.ocrExtractedMeta.subjectName} · Legal Attestation Signed
                          </p>
                        </div>

                        {/* Live Quorum Progress */}
                        <QuorumProgressMeter
                          approvedCount={approveVotes.length}
                          requiredK={requiredK}
                          totalVerified={verifiedAssignedCount}
                        />

                        {/* Veto Cooling Banner */}
                        {policy.state === 'VETO_COOLING_WINDOW' && activeClaim.vetoEndsAt && (
                          <div className="border border-amber-200 bg-amber-50 rounded-md p-4 flex items-start gap-3 text-xs">
                            <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <div className="space-y-1">
                              <p className="font-semibold text-amber-950">
                                Owner Veto Cooling-Off Window Active ({timing.nextMilestoneDays}d remaining)
                              </p>
                              <p className="text-amber-900/90">
                                Quorum has been met, but release is held until {formatDateTime(activeClaim.vetoEndsAt)}. If {user.fullName} authenticates a check-in before then, this claim is revoked. Use the Time-Machine Drawer to advance +{policy.vetoWindowDays} days and test release, or switch to Owner to test Veto.
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Current Nominee Vote Action */}
                        {policy.state === 'CLAIM_UNDER_REVIEW' && (
                          myVote ? (
                            <div className="border border-emerald-200 bg-emerald-50 rounded-md p-4 text-xs flex items-center gap-2.5 text-emerald-900">
                              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                              <span>
                                You voted <strong>{myVote.decision}</strong> on {formatDateTime(myVote.votedAt)} and released{' '}
                                {Object.keys(myVote.submittedDecryptedSharesByItem).length} unwrapped Shamir share(s). Switch to another custodian in the Time-Machine Drawer to continue quorum voting.
                              </span>
                            </div>
                          ) : (
                            <div className="bg-slate-50 border border-slate-200 rounded-md p-5 space-y-4">
                              <div>
                                <h3 className="text-sm font-semibold text-slate-950">
                                  Unwrap Your RSA-OAEP Shamir Share &amp; Cast Vote
                                </h3>
                                <p className="text-xs text-slate-600 mt-0.5">
                                  Enter your custodian recovery passphrase (or load your exported .json keyfile) to decrypt your RSA-OAEP private key and release your Shamir share for this claim.
                                </p>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={`vote-pass-${activeClaim.id}`}
                                    className="block text-xs font-medium text-slate-700"
                                  >
                                    Nominee Recovery Passphrase
                                  </label>
                                  <input
                                    id={`vote-pass-${activeClaim.id}`}
                                    type="password"
                                    value={votePassphrases[activeClaim.id] ?? ''}
                                    onChange={(e) =>
                                      setVotePassphrases((prev) => ({
                                        ...prev,
                                        [activeClaim.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={
                                      activeNominee.demoPassphraseHint
                                        ? `Sample key: ${activeNominee.demoPassphraseHint}`
                                        : 'Enter nominee passphrase'
                                    }
                                    className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                                  />
                                  {activeNominee.demoPassphraseHint && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setVotePassphrases((prev) => ({
                                          ...prev,
                                          [activeClaim.id]: activeNominee.demoPassphraseHint!,
                                        }))
                                      }
                                      className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                                    >
                                      Autofill Sample Passphrase ({activeNominee.demoPassphraseHint})
                                    </button>
                                  )}
                                </div>

                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={`vote-comment-${activeClaim.id}`}
                                    className="block text-xs font-medium text-slate-700"
                                  >
                                    Verification Note (Optional)
                                  </label>
                                  <input
                                    id={`vote-comment-${activeClaim.id}`}
                                    type="text"
                                    value={voteComments[activeClaim.id] ?? ''}
                                    onChange={(e) =>
                                      setVoteComments((prev) => ({
                                        ...prev,
                                        [activeClaim.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Confirmed authenticity with family / counsel"
                                    className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                <label className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer underline">
                                  {loadedKeyfiles[activeClaim.id]
                                    ? `Loaded Keyfile: ${loadedKeyfiles[activeClaim.id].nomineeName}`
                                    : 'Optional: Load Exported Recovery Keyfile (.json)'}
                                  <input
                                    type="file"
                                    accept=".json"
                                    onChange={(e) => handleKeyfileUpload(activeClaim.id, e)}
                                    className="sr-only"
                                  />
                                </label>

                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    disabled={voteBusyId === activeClaim.id}
                                    onClick={() => handleCastVote(policy, activeClaim, 'REJECT')}
                                    className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:border-red-300 hover:text-red-700 cursor-pointer"
                                  >
                                    Reject Claim
                                  </button>
                                  <button
                                    type="button"
                                    disabled={voteBusyId === activeClaim.id}
                                    onClick={() => handleCastVote(policy, activeClaim, 'APPROVE')}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    {voteBusyId === activeClaim.id
                                      ? 'Unwrapping RSA Share...'
                                      : 'Approve & Release My Shamir Share'}
                                  </button>
                                </div>
                              </div>

                              {voteErrors[activeClaim.id] && (
                                <p role="alert" className="text-xs text-red-700">
                                  {voteErrors[activeClaim.id]}
                                </p>
                              )}
                            </div>
                          )
                        )}

                        {/* Vote Ledger */}
                        {claimVotes.length > 0 && (
                          <div className="space-y-1.5 text-xs">
                            <p className="text-slate-600 font-medium">Recorded Custodian Votes</p>
                            <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-slate-50/50">
                              {claimVotes.map((v) => {
                                const voter = nominees.find((n) => n.id === v.nomineeId);
                                return (
                                  <div
                                    key={v.id}
                                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <span className="text-slate-900 font-medium">
                                      {voter?.name ?? v.nomineeId}{' '}
                                      <span className="text-slate-500 font-normal">· {v.comment}</span>
                                    </span>
                                    <span
                                      className={`font-mono font-semibold ${
                                        v.decision === 'APPROVE'
                                          ? 'text-emerald-700'
                                          : 'text-red-700'
                                      }`}
                                    >
                                      {v.decision} ({Object.keys(v.submittedDecryptedSharesByItem).length} shares)
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                  {/* RELEASED -> Unlocked Nominee Legacy Inbox */}
                  {policy.state === 'RELEASED' && (
                    <div className="space-y-5">
                      <div className="border border-emerald-200 bg-emerald-50 rounded-md p-4 flex items-start gap-3 text-xs">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="font-semibold text-emerald-950">
                            Legacy Inbox Unlocked via Shamir GF(2⁸) Share Reconstruction
                          </p>
                          <p className="text-emerald-900/90">
                            Showing strictly the items routed to <strong>{activeNominee.name}</strong> under the Owner&apos;s per-item routing matrix. Items assigned exclusively to other custodians remain cryptographically inaccessible here.
                          </p>
                        </div>
                      </div>

                      {unlockedItems.length === 0 ? (
                        <p className="text-xs text-slate-600">
                          No private items in this policy were routed directly to {activeNominee.name}.
                        </p>
                      ) : (
                        <div className="space-y-4">
                          {unlockedItems.map((u) => (
                            <div
                              key={u.record.id}
                              className="bg-slate-50 border border-slate-200 rounded-md p-5 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-[11px] font-mono font-medium text-blue-700">
                                    {getItemTypeLabel(u.record.type)} · Reconstructed DEK Verified
                                  </p>
                                  <h3 className="text-base font-semibold text-slate-950 mt-0.5">
                                    {u.title}
                                  </h3>
                                </div>
                                {u.decryptedFileUrl && u.record.fileMeta && (
                                  <a
                                    href={u.decryptedFileUrl}
                                    download={u.record.fileMeta.fileName}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Download {u.record.fileMeta.fileName}
                                  </a>
                                )}
                              </div>

                              {u.payload.secretFields && u.payload.secretFields.length > 0 && (
                                <div className="divide-y divide-slate-200 border border-slate-200 rounded bg-white">
                                  {u.payload.secretFields.map((f) => (
                                    <div
                                      key={f.id}
                                      className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                    >
                                      <span className="text-slate-500">{f.label}</span>
                                      <span className="font-mono text-slate-900">{f.value}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {u.payload.markdownBody && (
                                <pre className="text-xs text-slate-800 whitespace-pre-wrap font-[var(--font-sans)] leading-relaxed">
                                  {u.payload.markdownBody}
                                </pre>
                              )}

                              {u.payload.documentDescription && (
                                <p className="text-xs text-slate-700">
                                  {u.payload.documentDescription}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Routing transparency for external & public items */}
                      {(externalRules.length > 0 || publicRules.length > 0) && (
                        <div className="border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-600">
                          {externalRules.map((er) => (
                            <p key={er.id} className="flex items-center gap-2">
                              <Mail className="w-3.5 h-3.5 text-slate-500" />
                              External email dispatch sent to: {er.externalEmails.join(', ')}
                            </p>
                          ))}
                          {publicRules.map((pr) => (
                            <div key={pr.id} className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                Public Confession Link live at{' '}
                                <span className="font-mono font-medium text-blue-700">/reveal/{pr.publicRevealSlug}</span>
                              </span>
                              <button
                                type="button"
                                onClick={onSwitchToPublicViewer}
                                className="text-blue-700 font-medium underline hover:text-blue-900 cursor-pointer"
                              >
                                Open Public Broadcast View
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VAULT OWNER ESCALATION & VETO CONTROL CENTER
  // =========================================================================
  const escalatingPolicies = policies.filter(
    (p) =>
      p.state === 'ALERT_1_SENT' ||
      p.state === 'ALERT_2_SENT' ||
      p.state === 'ALERT_3_SENT' ||
      p.state === 'NOMINEE_TRIGGERED' ||
      p.state === 'CLAIM_UNDER_REVIEW' ||
      p.state === 'VETO_COOLING_WINDOW'
  );

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-6 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
          Escalation Monitor &amp; Claim Portal
        </h1>
        <p className="text-sm text-slate-600">
          Track live 4-alert dead-man&apos;s switch timelines, execute Owner Veto overrides, or switch into any custodian session to verify proof and cast shares.
        </p>
      </div>

      {/* Urgent Owner Veto Safeguard Banner */}
      {escalatingPolicies.length > 0 && (
        <div
          role="alert"
          className="border border-red-200 bg-red-50 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-red-950">
                Escalation Active on {escalatingPolicies.length} Policy(ies) — Owner Veto Available
              </h2>
              <p className="text-xs text-red-800 leading-relaxed max-w-2xl">
                Executing an authenticated check-in immediately resets all escalating alerts and Veto Cooling-Off Windows to ACTIVE, revokes pending custodian claims, and dispatches a security veto alert.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOwnerVetoOverride}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="w-4 h-4" />
            I Am Alive — Veto &amp; Reset All Alerts
          </button>
        </div>
      )}

      {/* Policy Escalation Cards */}
      <div className="space-y-6">
        {policies.map((policy) => {
          const stateMeta = getPolicyStateMeta(policy.state);
          const activeClaim = claims.find(
            (c) =>
              c.policyId === policy.id &&
              (c.status === 'PENDING_QUORUM' ||
                c.status === 'VETO_COOLING' ||
                c.status === 'RELEASED')
          );
          const timing = computePolicyTiming(policy, user.lastCheckInAt, nowMs, activeClaim);
          const assignedNominees = nominees.filter((n) => policy.assignedNomineeIds.includes(n.id));
          const claimVotes = activeClaim ? votes.filter((v) => v.claimId === activeClaim.id) : [];

          return (
            <motion.article
              key={policy.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-950">{policy.name}</h2>
                  <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                    Inactive for {Math.floor(timing.daysSinceCheckIn)}d · {timing.nextMilestoneLabel}
                    {timing.nextMilestoneDays > 0 ? ` in ${timing.nextMilestoneDays}d` : ''}
                  </p>
                </div>
                <span className={`text-xs font-mono font-semibold ${stateMeta.textColorClass}`}>
                  {stateMeta.label}
                </span>
              </div>

              {/* 8-stage Deterministic Lifecycle Infographic Track */}
              <div className="bg-slate-50/70 border border-slate-200 rounded-md px-4 py-4">
                <EscalationTimelineTrack policy={policy} />
              </div>

              {/* Active Claim / Quick Persona Jump */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  <span className="font-medium">Inspect as Nominee:</span>
                  {assignedNominees.map((nom) => (
                    <button
                      key={nom.id}
                      type="button"
                      onClick={() => onSwitchToNominee(nom.id)}
                      className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer"
                    >
                      <MonogramAvatar name={nom.name} status={nom.status} size="sm" />
                      <span className="font-medium">{nom.name}</span>
                    </button>
                  ))}
                </div>
                {policy.state === 'RELEASED' && (
                  <button
                    type="button"
                    onClick={onSwitchToPublicViewer}
                    className="text-blue-700 font-medium underline hover:text-blue-900 cursor-pointer"
                  >
                    Open Public Confession Broadcast
                  </button>
                )}
              </div>

              {activeClaim && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-md p-3.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <AlertTriangle className="w-3.5 h-3.5 inline mr-1.5 text-amber-600" />
                    Claim Ref <span className="font-mono font-medium">{activeClaim.ocrExtractedMeta.referenceNumber}</span> ({activeClaim.ocrExtractedMeta.documentType}) · {claimVotes.filter((v) => v.decision === 'APPROVE').length} approval share(s) submitted
                  </span>
                  {activeClaim.vetoEndsAt && policy.state === 'VETO_COOLING_WINDOW' && (
                    <span className="font-mono font-semibold text-amber-800">
                      Veto ends {formatShortDate(activeClaim.vetoEndsAt)}
                    </span>
                  )}
                </div>
              )}
            </motion.article>
          );
        })}
      </div>
    </div>
  );
}
