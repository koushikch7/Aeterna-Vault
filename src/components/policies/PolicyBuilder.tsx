import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Edit3,
  Globe,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { POLICY_DEFAULTS } from '../../config/defaults';
import {
  calculateRequiredQuorum,
  computeNomineePoolHealth,
  computePolicyTiming,
} from '../../engine/escalationEngine';
import type {
  ClaimSubmission,
  DecryptedVaultItem,
  NomineeKeyShare,
  NomineeRecord,
  PolicyItemRule,
  QuorumType,
  RecipientMode,
  ReleasePolicyRecord,
} from '../../types/vault';
import { getPolicyStateMeta, getRecipientModeLabel } from '../../utils/formatters';
import {
  EASE_OUT_EXPO,
  EscalationTimelineTrack,
  MonogramAvatar,
  QuorumTopologyGraph,
} from '../visuals/VaultInfographics';

interface PolicyBuilderProps {
  policies: ReleasePolicyRecord[];
  policyRules: PolicyItemRule[];
  vaultItems: DecryptedVaultItem[];
  nominees: NomineeRecord[];
  nomineeKeyShares: NomineeKeyShare[];
  claims: ClaimSubmission[];
  lastCheckInAt: number;
  nowMs: number;
  onSavePolicy: (
    policyData: Omit<
      ReleasePolicyRecord,
      'id' | 'userId' | 'state' | 'stateChangedAt' | 'alertsSentCount' | 'createdAt' | 'updatedAt'
    > & { id?: string },
    rules: Array<Omit<PolicyItemRule, 'id' | 'policyId'> & { id?: string }>
  ) => Promise<void>;
  onDeletePolicy: (policyId: string) => Promise<void>;
}

interface DraftRule {
  id?: string;
  vaultItemId: string;
  recipientMode: RecipientMode;
  targetNomineeIds: string[];
  externalEmailsText: string;
  publicRevealSlug: string;
  burnAfterRead: boolean;
}

const INPUT_CLASS =
  'w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors';

export function PolicyBuilder({
  policies,
  policyRules,
  vaultItems,
  nominees,
  nomineeKeyShares,
  claims,
  lastCheckInAt,
  nowMs,
  onSavePolicy,
  onDeletePolicy,
}: PolicyBuilderProps) {
  const [editingId, setEditingId] = useState<string | 'NEW' | null>(null);

  // Policy draft fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [inactivityDays, setInactivityDays] = useState<number>(POLICY_DEFAULTS.inactivityDays);
  const [alertIntervalDays, setAlertIntervalDays] = useState<number>(
    POLICY_DEFAULTS.alertIntervalDays
  );
  const [vetoWindowDays, setVetoWindowDays] = useState<number>(POLICY_DEFAULTS.vetoWindowDays);
  const [quorumType, setQuorumType] = useState<QuorumType>(POLICY_DEFAULTS.quorumType);
  const [quorumPercent, setQuorumPercent] = useState<number>(POLICY_DEFAULTS.quorumPercent);
  const [customThresholdCount, setCustomThresholdCount] = useState(2);
  const [requireProofDoc, setRequireProofDoc] = useState<boolean>(POLICY_DEFAULTS.requireProofDoc);
  const [assignedNomineeIds, setAssignedNomineeIds] = useState<string[]>([]);
  const [draftRules, setDraftRules] = useState<DraftRule[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openNewPolicy = () => {
    const verifiedIds = nominees.filter((n) => n.status === 'VERIFIED').map((n) => n.id);
    setEditingId('NEW');
    setName('');
    setDescription('');
    setInactivityDays(POLICY_DEFAULTS.inactivityDays);
    setAlertIntervalDays(POLICY_DEFAULTS.alertIntervalDays);
    setVetoWindowDays(POLICY_DEFAULTS.vetoWindowDays);
    setQuorumType(POLICY_DEFAULTS.quorumType);
    setQuorumPercent(POLICY_DEFAULTS.quorumPercent);
    setCustomThresholdCount(Math.max(1, Math.min(2, verifiedIds.length)));
    setRequireProofDoc(POLICY_DEFAULTS.requireProofDoc);
    setAssignedNomineeIds(verifiedIds);
    setDraftRules([]);
    setError(null);
  };

  const openEditPolicy = (policy: ReleasePolicyRecord) => {
    setEditingId(policy.id);
    setName(policy.name);
    setDescription(policy.description);
    setInactivityDays(policy.inactivityDays);
    setAlertIntervalDays(policy.alertIntervalDays);
    setVetoWindowDays(policy.vetoWindowDays);
    setQuorumType(policy.quorumType);
    setQuorumPercent(policy.quorumPercent);
    setCustomThresholdCount(policy.customThresholdCount);
    setRequireProofDoc(policy.requireProofDoc);
    setAssignedNomineeIds([...policy.assignedNomineeIds]);

    const existingRules = policyRules
      .filter((r) => r.policyId === policy.id)
      .map<DraftRule>((r) => ({
        id: r.id,
        vaultItemId: r.vaultItemId,
        recipientMode: r.recipientMode,
        targetNomineeIds: [...r.targetNomineeIds],
        externalEmailsText: r.externalEmails.join(', '),
        publicRevealSlug: r.publicRevealSlug ?? `reveal-${r.vaultItemId.slice(-6)}`,
        burnAfterRead: r.burnAfterRead,
      }));
    setDraftRules(existingRules);
    setError(null);
  };

  const toggleNominee = (nomineeId: string) => {
    setAssignedNomineeIds((prev) =>
      prev.includes(nomineeId) ? prev.filter((id) => id !== nomineeId) : [...prev, nomineeId]
    );
  };

  const toggleItemInMatrix = (item: DecryptedVaultItem) => {
    setDraftRules((prev) => {
      const exists = prev.find((r) => r.vaultItemId === item.record.id);
      if (exists) {
        return prev.filter((r) => r.vaultItemId !== item.record.id);
      }
      const isConfession = item.record.type === 'CONFESSION';
      return [
        ...prev,
        {
          vaultItemId: item.record.id,
          recipientMode: isConfession ? 'PUBLIC_ONE_TIME_LINK' : 'ALL_NOMINEES',
          targetNomineeIds: assignedNomineeIds.slice(0, 2),
          externalEmailsText: '',
          publicRevealSlug: item.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 36),
          burnAfterRead: isConfession ? Boolean(item.payload.burnAfterReadDefault) : false,
        },
      ];
    });
  };

  const updateRule = (vaultItemId: string, patch: Partial<DraftRule>) => {
    setDraftRules((prev) =>
      prev.map((r) => (r.vaultItemId === vaultItemId ? { ...r, ...patch } : r))
    );
  };

  const toggleRuleTargetNominee = (vaultItemId: string, nomineeId: string) => {
    setDraftRules((prev) =>
      prev.map((r) => {
        if (r.vaultItemId !== vaultItemId) return r;
        const exists = r.targetNomineeIds.includes(nomineeId);
        return {
          ...r,
          targetNomineeIds: exists
            ? r.targetNomineeIds.filter((id) => id !== nomineeId)
            : [...r.targetNomineeIds, nomineeId],
        };
      })
    );
  };

  const verifiedSelectedCount = nominees.filter(
    (n) => assignedNomineeIds.includes(n.id) && n.status === 'VERIFIED' && Boolean(n.publicKeyB64)
  ).length;

  const computedK = calculateRequiredQuorum(
    verifiedSelectedCount,
    quorumType,
    quorumPercent,
    customThresholdCount
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Policy name is required.');
      return;
    }
    if (assignedNomineeIds.length === 0) {
      setError('Assign at least one verified nominee to this release policy.');
      return;
    }
    if (verifiedSelectedCount === 0) {
      setError('At least one assigned nominee must have completed RSA-OAEP key setup.');
      return;
    }

    const normalizedRules = draftRules.map((r) => ({
      id: r.id,
      vaultItemId: r.vaultItemId,
      recipientMode: r.recipientMode,
      targetNomineeIds:
        r.recipientMode === 'SPECIFIC_NOMINEES'
          ? r.targetNomineeIds.filter((id) => assignedNomineeIds.includes(id))
          : [],
      externalEmails:
        r.recipientMode === 'EXTERNAL_RECIPIENTS'
          ? r.externalEmailsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      publicRevealSlug:
        r.recipientMode === 'PUBLIC_ONE_TIME_LINK'
          ? r.publicRevealSlug.trim() || `reveal-${r.vaultItemId.slice(-6)}`
          : undefined,
      burnAfterRead: r.recipientMode === 'PUBLIC_ONE_TIME_LINK' ? r.burnAfterRead : false,
      burnedAt: null,
    }));

    setSaving(true);
    try {
      await onSavePolicy(
        {
          id: editingId === 'NEW' ? undefined : editingId ?? undefined,
          name: name.trim(),
          description: description.trim(),
          inactivityDays: Math.max(1, inactivityDays),
          alertIntervalDays: Math.max(1, alertIntervalDays),
          vetoWindowDays: Math.max(1, vetoWindowDays),
          quorumType,
          quorumPercent,
          customThresholdCount,
          requireProofDoc,
          assignedNomineeIds,
        },
        normalizedRules
      );
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save policy and split shares.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Conditional Release Policies
          </h1>
          <p className="text-sm text-slate-600">
            Configure inactivity clocks, 4-step escalation intervals, Shamir quorum thresholds, and per-item recipient routing.
          </p>
        </div>
        {!editingId && (
          <button
            type="button"
            onClick={openNewPolicy}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            New Release Policy
          </button>
        )}
      </div>

      {/* Policy Editor View */}
      {editingId && (
        <form
          onSubmit={handleSubmit}
          className="border border-slate-200 bg-white shadow-xs rounded-lg p-6 space-y-8"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-950">
                {editingId === 'NEW' ? 'Create Conditional Release Policy' : `Edit Policy — ${name}`}
              </h2>
              <p className="text-xs text-slate-500">
                Saving re-splits every linked item&apos;s 256-bit DEK via Shamir GF(2⁸) and wraps shares with each verified custodian&apos;s RSA-OAEP public key.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              aria-label="Close policy editor"
              className="text-slate-400 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Section 1: Identity & Timers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="pol-name" className="block text-xs font-medium text-slate-700">
                Policy Name
              </label>
              <input
                id="pol-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Property & Wills Policy"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pol-desc" className="block text-xs font-medium text-slate-700">
                Purpose Summary
              </label>
              <input
                id="pol-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Who this policy protects and when it activates"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          {/* Section 2: Inactivity & Escalation Clocks */}
          <div className="space-y-4 border-t border-slate-200 pt-6">
            <h3 className="text-sm font-semibold text-slate-950">
              01. Inactivity &amp; 4-Step Escalation Schedule
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="pol-inactivity" className="block text-xs font-medium text-slate-700">
                  Inactivity Threshold (Days)
                </label>
                <select
                  id="pol-inactivity"
                  value={inactivityDays}
                  onChange={(e) => setInactivityDays(Number(e.target.value))}
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {[14, 30, 60, 90, 180, 365].map((d) => (
                    <option key={d} value={d}>
                      {d} days before Alert 1
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="pol-interval" className="block text-xs font-medium text-slate-700">
                  Interval Between Alerts 1–4 (Days)
                </label>
                <select
                  id="pol-interval"
                  value={alertIntervalDays}
                  onChange={(e) => setAlertIntervalDays(Number(e.target.value))}
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {[3, 7, 14].map((d) => (
                    <option key={d} value={d}>
                      Every {d} days
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="pol-veto" className="block text-xs font-medium text-slate-700">
                  Owner Veto Cooling-Off Window (Days)
                </label>
                <select
                  id="pol-veto"
                  value={vetoWindowDays}
                  onChange={(e) => setVetoWindowDays(Number(e.target.value))}
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {[3, 7, 14, 30].map((d) => (
                    <option key={d} value={d}>
                      {d} days grace period after quorum
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-md px-4 py-3 text-xs font-mono text-slate-600">
              <span>Alert 1: T+{inactivityDays}d</span>
              <span>Alert 2: T+{inactivityDays + alertIntervalDays}d</span>
              <span>Alert 3: T+{inactivityDays + 2 * alertIntervalDays}d</span>
              <span className="text-blue-700 font-semibold">
                Alert 4 (Nominees): T+{inactivityDays + 3 * alertIntervalDays}d
              </span>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={requireProofDoc}
                onChange={(e) => setRequireProofDoc(e.target.checked)}
                className="accent-slate-900"
              />
              Require Death Certificate, Hospital Incapacitation Certificate, or Legal Absence Order before quorum voting opens
            </label>
          </div>

          {/* Section 3: Nominee Pool & Shamir Quorum */}
          <div className="space-y-4 border-t border-slate-200 pt-6">
            <h3 className="text-sm font-semibold text-slate-950">
              02. Assigned Nominees &amp; Cryptographic Quorum Threshold
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {nominees.map((nom) => {
                const selected = assignedNomineeIds.includes(nom.id);
                return (
                  <label
                    key={nom.id}
                    className={`flex items-start gap-3 p-3 rounded-md border cursor-pointer transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleNominee(nom.id)}
                      className="mt-0.5 accent-blue-700"
                    />
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold text-slate-900 truncate">
                        {nom.name} · <span className="font-normal text-slate-500">{nom.relationship}</span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {nom.status === 'VERIFIED'
                          ? `RSA-OAEP Verified (${nom.publicKeyFingerprint?.slice(0, 11)}…)`
                          : nom.status}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
              {(
                [
                  { id: 'ALL', label: '100% Unanimous', desc: 'Every verified nominee must submit their share' },
                  { id: 'PERCENTAGE', label: 'Percentage Supermajority', desc: 'Default 75% quorum — ceil(pct * N)' },
                  { id: 'CUSTOM_COUNT', label: 'Custom Threshold (K of N)', desc: 'Choose exact minimum share count K' },
                ] as Array<{ id: QuorumType; label: string; desc: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setQuorumType(opt.id)}
                  className={`text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                    quorumType === opt.id
                      ? 'border-blue-600 bg-blue-50/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">{opt.label}</p>
                  <p className="text-[11px] text-slate-500 mt-1">{opt.desc}</p>
                </button>
              ))}
            </div>

            {quorumType === 'PERCENTAGE' && (
              <div className="flex items-center gap-4">
                <label htmlFor="quorum-pct" className="text-xs text-slate-700 whitespace-nowrap">
                  Quorum Percentage: <strong className="font-mono text-slate-950">{quorumPercent}%</strong>
                </label>
                <input
                  id="quorum-pct"
                  type="range"
                  min={50}
                  max={100}
                  step={5}
                  value={quorumPercent}
                  onChange={(e) => setQuorumPercent(Number(e.target.value))}
                  className="flex-1 accent-blue-700"
                />
              </div>
            )}

            {quorumType === 'CUSTOM_COUNT' && (
              <div className="flex items-center gap-3">
                <label htmlFor="quorum-custom-k" className="text-xs text-slate-700">
                  Minimum Required Shares (K):
                </label>
                <input
                  id="quorum-custom-k"
                  type="number"
                  min={1}
                  max={Math.max(1, verifiedSelectedCount)}
                  value={customThresholdCount}
                  onChange={(e) => setCustomThresholdCount(Number(e.target.value))}
                  className="w-24 bg-white border border-slate-300 rounded-md px-3 py-1.5 text-sm font-mono text-slate-900"
                />
              </div>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 font-medium">
                Cryptographic Shamir Enforcement:
              </span>
              <span className="font-mono text-blue-700 font-semibold">
                {verifiedSelectedCount > 0
                  ? `${computedK} of ${verifiedSelectedCount} verified shares required to reconstruct DEKs`
                  : 'Select verified nominees to compute Shamir threshold'}
              </span>
            </div>

            {assignedNomineeIds.length > 0 && (
              <QuorumTopologyGraph
                nominees={nominees.filter((n) => assignedNomineeIds.includes(n.id))}
                requiredK={computedK}
                totalVerified={verifiedSelectedCount}
                policyLabel={name.trim() || 'Draft Release Policy Quorum'}
              />
            )}
          </div>

          {/* Section 4: Per-Item Conditional Routing Matrix */}
          <div className="space-y-4 border-t border-slate-200 pt-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-950">
                03. Per-Item Conditional Routing Matrix
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select which encrypted Vault Items are governed by this policy and who receives each item upon release.
              </p>
            </div>

            <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-slate-50/50">
              {vaultItems.map((item) => {
                const rule = draftRules.find((r) => r.vaultItemId === item.record.id);
                const included = Boolean(rule);

                return (
                  <div key={item.record.id} className="p-4 space-y-3 bg-white first:rounded-t-md last:rounded-b-md">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => toggleItemInMatrix(item)}
                          className="accent-blue-700"
                        />
                        <span className="text-sm font-medium text-slate-900">{item.title}</span>
                        <span className="text-xs text-slate-500 font-mono">{item.record.type}</span>
                      </label>

                      {rule && (
                        <select
                          aria-label={`Routing mode for ${item.title}`}
                          value={rule.recipientMode}
                          onChange={(e) =>
                            updateRule(item.record.id, {
                              recipientMode: e.target.value as RecipientMode,
                            })
                          }
                          className="bg-white border border-slate-300 rounded-md px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                        >
                          <option value="ALL_NOMINEES">Release to All Policy Nominees</option>
                          <option value="SPECIFIC_NOMINEES">Release to Specific Nominees Only</option>
                          <option value="EXTERNAL_RECIPIENTS">Dispatch to External Emails</option>
                          <option value="PUBLIC_ONE_TIME_LINK">Publish to One-Time Public Link</option>
                        </select>
                      )}
                    </div>

                    {rule?.recipientMode === 'SPECIFIC_NOMINEES' && (
                      <div className="pl-7 flex flex-wrap items-center gap-4 text-xs">
                        <span className="text-slate-500">Authorized recipients:</span>
                        {nominees
                          .filter((n) => assignedNomineeIds.includes(n.id))
                          .map((n) => (
                            <label key={n.id} className="flex items-center gap-1.5 text-slate-800 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={rule.targetNomineeIds.includes(n.id)}
                                onChange={() => toggleRuleTargetNominee(item.record.id, n.id)}
                                className="accent-blue-700"
                              />
                              {n.name}
                            </label>
                          ))}
                      </div>
                    )}

                    {rule?.recipientMode === 'EXTERNAL_RECIPIENTS' && (
                      <div className="pl-7">
                        <input
                          type="text"
                          value={rule.externalEmailsText}
                          onChange={(e) =>
                            updateRule(item.record.id, { externalEmailsText: e.target.value })
                          }
                          placeholder="Comma-separated recipient emails (e.g. family@example.com, counsel@example.org)"
                          aria-label={`External recipient emails for ${item.title}`}
                          className="w-full bg-white border border-slate-300 rounded-md px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    )}

                    {rule?.recipientMode === 'PUBLIC_ONE_TIME_LINK' && (
                      <div className="pl-7 flex flex-col sm:flex-row sm:items-center gap-4 text-xs">
                        <div className="flex items-center gap-2 flex-1">
                          <span className="text-slate-500 font-mono">/reveal/</span>
                          <input
                            type="text"
                            value={rule.publicRevealSlug}
                            onChange={(e) =>
                              updateRule(item.record.id, { publicRevealSlug: e.target.value })
                            }
                            aria-label={`Public reveal slug for ${item.title}`}
                            className="flex-1 bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <label className="flex items-center gap-2 text-amber-800 font-medium cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={rule.burnAfterRead}
                            onChange={(e) =>
                              updateRule(item.record.id, { burnAfterRead: e.target.checked })
                            }
                            className="accent-amber-700"
                          />
                          Burn After First Read
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Splitting DEKs & Wrapping RSA Shares...' : 'Save Policy & Distribute Shamir Shares'}
            </button>
          </div>
        </form>
      )}

      {/* Existing Policies List */}
      {!editingId && (
        <div className="space-y-5">
          {policies.length === 0 ? (
            <div className="border border-slate-200 bg-slate-50/50 rounded-lg p-12 text-center space-y-3">
              <ShieldCheck className="w-7 h-7 text-slate-400 mx-auto" />
              <h2 className="text-base font-semibold text-slate-900">
                No release policies configured
              </h2>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                Create a conditional release policy to arm your inactivity dead-man&apos;s switch and split item keys across verified nominees.
              </p>
            </div>
          ) : (
            policies.map((policy) => {
              const stateMeta = getPolicyStateMeta(policy.state);
              const health = computeNomineePoolHealth(policy, nominees);
              const activeClaim = claims.find(
                (c) =>
                  c.policyId === policy.id &&
                  (c.status === 'PENDING_QUORUM' || c.status === 'VETO_COOLING' || c.status === 'RELEASED')
              );
              const timing = computePolicyTiming(policy, lastCheckInAt, nowMs, activeClaim);
              const rules = policyRules.filter((r) => r.policyId === policy.id);
              const sharesCount = nomineeKeyShares.filter((s) => s.policyId === policy.id).length;

              return (
                <motion.article
                  key={policy.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                  className="border border-slate-200 bg-white rounded-lg p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h2 className="text-lg font-semibold text-slate-950">{policy.name}</h2>
                        <span className={`text-xs font-semibold font-mono ${stateMeta.textColorClass}`}>
                          {stateMeta.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 max-w-2xl">{policy.description}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditPolicy(policy)}
                        disabled={policy.state === 'RELEASED'}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Configure Policy &amp; Routing
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePolicy(policy.id)}
                        aria-label={`Delete policy ${policy.name}`}
                        className="p-2 text-slate-400 hover:text-red-600 cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* 8-Stage Escalation Pipeline Infographic */}
                  <div className="bg-slate-50/70 border border-slate-200 rounded-md px-4 py-4">
                    <EscalationTimelineTrack policy={policy} />
                  </div>

                  {/* Flat 4-Column Parameters Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-y border-slate-200 py-4 text-xs">
                    <div>
                      <p className="text-slate-500">Inactivity / Intervals</p>
                      <p className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                        {policy.inactivityDays}d · Alerts every {policy.alertIntervalDays}d
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Shamir Quorum</p>
                      <p className="font-mono font-semibold text-blue-700 tabular-nums mt-0.5">
                        {health.requiredK}-of-{health.verifiedCount} shares ({sharesCount} total wrapped)
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Owner Veto Window</p>
                      <p className="font-mono font-medium text-slate-900 tabular-nums mt-0.5">
                        {policy.vetoWindowDays}d grace · Proof {policy.requireProofDoc ? 'Required' : 'Optional'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Next Milestone</p>
                      <p className="font-mono font-medium text-slate-800 tabular-nums mt-0.5">
                        {timing.nextMilestoneLabel}
                        {timing.nextMilestoneDays > 0 ? ` (${timing.nextMilestoneDays}d)` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Assigned Nominee Roster Strip */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500 font-medium mr-1">Custodians:</span>
                    {nominees
                      .filter((n) => policy.assignedNomineeIds.includes(n.id))
                      .map((nom) => (
                        <span
                          key={nom.id}
                          className="inline-flex items-center gap-1.5 pr-2 text-slate-700 font-medium"
                        >
                          <MonogramAvatar name={nom.name} status={nom.status} size="sm" />
                          <span>{nom.name}</span>
                        </span>
                      ))}
                  </div>

                  {/* Routing Matrix Summary */}
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-600">
                      Item Routing Rules ({rules.length} linked records)
                    </p>
                    {rules.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No vault items linked yet. Click &ldquo;Configure Policy &amp; Routing&rdquo; to assign encrypted items.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-slate-50/50">
                        {rules.map((rule) => {
                          const item = vaultItems.find((v) => v.record.id === rule.vaultItemId);
                          const targetNames = rule.targetNomineeIds
                            .map((id) => nominees.find((n) => n.id === id)?.name)
                            .filter(Boolean);

                          const ModeIcon =
                            rule.recipientMode === 'ALL_NOMINEES'
                              ? Users
                              : rule.recipientMode === 'SPECIFIC_NOMINEES'
                              ? UserCheck
                              : rule.recipientMode === 'EXTERNAL_RECIPIENTS'
                              ? Mail
                              : Globe;

                          return (
                            <div
                              key={rule.id}
                              className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-medium text-slate-900 flex items-center gap-2">
                                <ModeIcon className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                                {item?.title ?? rule.vaultItemId}
                              </span>
                              <span className="text-slate-600 font-mono">
                                {getRecipientModeLabel(rule.recipientMode)}
                                {rule.recipientMode === 'SPECIFIC_NOMINEES' && targetNames.length > 0
                                  ? ` → ${targetNames.join(', ')}`
                                  : ''}
                                {rule.recipientMode === 'EXTERNAL_RECIPIENTS' &&
                                rule.externalEmails.length > 0
                                  ? ` → ${rule.externalEmails.join(', ')}`
                                  : ''}
                                {rule.recipientMode === 'PUBLIC_ONE_TIME_LINK'
                                  ? ` → /reveal/${rule.publicRevealSlug}${rule.burnAfterRead ? ' (Burn After Read)' : ''}`
                                  : ''}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </motion.article>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
