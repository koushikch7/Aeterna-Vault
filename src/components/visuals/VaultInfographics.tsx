import React from 'react';
import { motion } from 'motion/react';
import {
  AlertOctagon,
  ArrowRight,
  Bell,
  BellRing,
  Check,
  Clock,
  FileKey2,
  Hourglass,
  KeyRound,
  Lock,
  Scale,
  ShieldCheck,
  Unlock,
  Users,
} from 'lucide-react';
import type {
  NomineeKeyShare,
  NomineeRecord,
  PolicyState,
  ReleasePolicyRecord,
} from '../../types/vault';
import type { VaultOverviewMetrics } from '../../utils/visualMetrics';
import { getInitials } from '../../utils/visualMetrics';

export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

/**
 * Institutional geometric shield mark for Aeterna Vault.
 */
export function AeternaLogo({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="#0F172A" />
      <path
        d="M16 6.25L23.5 9.5V15.6C23.5 20.1 20.3 23.8 16 25.25C11.7 23.8 8.5 20.1 8.5 15.6V9.5L16 6.25Z"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        fill="rgba(37, 99, 235, 0.22)"
      />
      <circle cx="16" cy="14.5" r="2" fill="#FFFFFF" />
      <path d="M16 16.5V19.75" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Clean enterprise typographic monogram avatar.
 */
export function MonogramAvatar({
  name,
  status = 'OWNER',
  size = 'md',
}: {
  name: string;
  status?: 'OWNER' | 'VERIFIED' | 'UNREACHABLE' | 'PENDING_KEY';
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials = getInitials(name);
  const sizeClass =
    size === 'sm'
      ? 'w-7 h-7 text-[11px]'
      : size === 'lg'
      ? 'w-11 h-11 text-sm'
      : 'w-9 h-9 text-xs';

  const ringClass =
    status === 'OWNER'
      ? 'border-slate-900 bg-slate-900 text-white'
      : status === 'VERIFIED'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : status === 'UNREACHABLE'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-slate-100 text-slate-700';

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} ${ringClass} rounded-full border flex items-center justify-center font-semibold font-mono tracking-tight shrink-0 select-none`}
    >
      {initials}
    </div>
  );
}

/**
 * Clean Whitepaper-Style Cryptographic Custody Schematic for the Sign-In Screen.
 * Zero dark glow or animated marching ants — crisp institutional documentation layout.
 */
export function CryptoArchitectureFlow() {
  const stages = [
    {
      num: '01',
      title: 'Key Derivation',
      spec: 'PBKDF2 · 600k',
      desc: 'Master key derived in browser RAM',
    },
    {
      num: '02',
      title: 'Record Encryption',
      spec: 'AES-256-GCM',
      desc: 'Unique 256-bit key & 12B IV per item',
    },
    {
      num: '03',
      title: 'Quorum Split',
      spec: 'Shamir GF(2⁸)',
      desc: 'Key split into K-of-N threshold shares',
    },
    {
      num: '04',
      title: 'Key Custody',
      spec: 'RSA-OAEP 2048',
      desc: 'Each share wrapped for its nominee',
    },
  ];

  return (
    <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-900">How End-to-End Custody Works</span>
        <span className="font-mono text-[11px] text-slate-500">All encryption runs locally in browser</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {stages.map((st, idx) => (
          <div
            key={st.num}
            className="relative bg-white border border-slate-200/90 rounded-md p-3 space-y-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-semibold text-blue-700">{st.num}</span>
              {idx < stages.length - 1 && (
                <ArrowRight
                  className="hidden sm:block w-3 h-3 text-slate-300"
                  aria-hidden="true"
                />
              )}
            </div>
            <p className="text-xs font-semibold text-slate-900">{st.title}</p>
            <p className="text-[11px] font-mono text-slate-600">{st.spec}</p>
            <p className="text-[11px] text-slate-500 leading-snug pt-0.5">{st.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Executive Vault Custody & Asset Distribution Summary for the Vault Dashboard.
 */
export function VaultCompositionInfographic({
  metrics,
  activePoliciesCount,
  escalatingPoliciesCount,
}: {
  metrics: VaultOverviewMetrics;
  activePoliciesCount: number;
  escalatingPoliciesCount: number;
}) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (metrics.armedPercent / 100) * circumference;

  return (
    <section
      aria-label="Vault Custody Coverage Overview"
      className="border border-slate-200 bg-white rounded-lg p-5 lg:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] grid grid-cols-1 lg:grid-cols-12 gap-6 items-center"
    >
      {/* Left: Crisp Radial Custody Ring */}
      <div className="lg:col-span-5 flex items-center gap-5 lg:border-r lg:border-slate-200 lg:pr-6">
        <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
          <svg
            viewBox="0 0 84 84"
            className="w-20 h-20 -rotate-90"
            role="img"
            aria-label={`${metrics.armedPercent}% of vault items covered by Shamir release policies`}
          >
            <circle cx="42" cy="42" r={radius} fill="none" stroke="#E2E8F0" strokeWidth="6" />
            <motion.circle
              cx="42"
              cy="42"
              r={radius}
              fill="none"
              stroke="#1D4ED8"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={{ strokeDashoffset: circumference }}
              animate={{ strokeDashoffset }}
              transition={{ duration: 0.6, ease: EASE_OUT_EXPO }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-sm font-semibold font-mono tabular-nums text-slate-900">
              {metrics.armedPercent}%
            </span>
            <span className="text-[10px] text-slate-500">Protected</span>
          </div>
        </div>

        <div className="space-y-1 min-w-0">
          <p className="text-xs font-medium text-slate-500">Policy & Quorum Coverage</p>
          <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.armedItems} / {metrics.totalItems}{' '}
            <span className="text-xs font-normal text-slate-500 font-sans">records covered</span>
          </p>
          <p className="text-xs text-slate-600 font-mono tabular-nums">
            {metrics.totalShares} wrapped shares · {metrics.verifiedNominees}/{metrics.totalNominees} verified nominees
          </p>
        </div>
      </div>

      {/* Right: Asset Composition Bar & Policy Readiness */}
      <div className="lg:col-span-7 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-900">Vault Asset Distribution</span>
          <span className="font-mono text-slate-600 tabular-nums">
            {activePoliciesCount} Active ·{' '}
            <span className={escalatingPoliciesCount > 0 ? 'text-red-700 font-semibold' : ''}>
              {escalatingPoliciesCount} Escalating
            </span>
          </span>
        </div>

        {/* Crisp horizontal proportion bar */}
        <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
          {metrics.totalItems === 0 ? (
            <div className="w-full h-full bg-slate-200/70" />
          ) : (
            metrics.categories
              .filter((c) => c.count > 0)
              .map((cat) => (
                <motion.div
                  key={cat.type}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                  style={{
                    width: `${(cat.count / metrics.totalItems) * 100}%`,
                    backgroundColor: cat.color,
                    transformOrigin: 'left center',
                  }}
                  title={`${cat.label}: ${cat.count} (${cat.percentage}%)`}
                  className="h-full first:rounded-l-full last:rounded-r-full border-r border-white last:border-r-0"
                />
              ))
          )}
        </div>

        {/* Clean unboxed legend */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-0.5">
          {metrics.categories.map((cat) => (
            <div key={cat.type} className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-2 text-slate-700 truncate">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: cat.color }}
                />
                <span className="truncate">{cat.label}</span>
              </span>
              <span className="font-mono tabular-nums text-slate-500 font-medium shrink-0">
                {cat.count}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * Enterprise Quorum Custody Matrix (replaces dark sci-fi orbit with Carta/Vanta-grade custody clarity).
 * Shows exact K-of-N threshold requirement alongside every assigned custodian's key readiness.
 */
export function QuorumTopologyGraph({
  nominees,
  requiredK,
  totalVerified,
  policyLabel,
  sharesCount,
}: {
  nominees: NomineeRecord[];
  requiredK: number;
  totalVerified: number;
  policyLabel: string;
  sharesCount?: number;
}) {
  const isHealthy = totalVerified >= requiredK && totalVerified > 0;
  const slots = Array.from({ length: Math.max(1, nominees.length) }, (_, idx) => idx);

  return (
    <div className="border border-slate-200 bg-white rounded-lg p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-slate-500">Quorum Key Custody Matrix</p>
          <h2 className="text-base font-semibold text-slate-900">{policyLabel}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
          <span className={isHealthy ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
            {isHealthy ? 'Quorum Healthy' : 'Quorum At Risk'}
          </span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-slate-900 font-semibold">
            {totalVerified > 0 ? `${requiredK} of ${totalVerified} required` : '0 verified'}
          </span>
          {sharesCount !== undefined && (
            <>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-slate-600">{sharesCount} shares wrapped</span>
            </>
          )}
        </div>
      </div>

      {/* Threshold slot bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>Minimum shares required to reconstruct vault keys (K={requiredK})</span>
          <span className="font-mono tabular-nums text-slate-700">
            {totalVerified} active / {nominees.length} assigned
          </span>
        </div>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
          {slots.map((idx) => {
            const nom = nominees[idx];
            const isVerified = nom?.status === 'VERIFIED' && Boolean(nom.publicKeyB64);
            const isRequiredSlot = idx < requiredK;
            return (
              <div
                key={idx}
                className={`h-2 rounded-full transition-colors ${
                  isVerified
                    ? isRequiredSlot
                      ? 'bg-blue-600'
                      : 'bg-emerald-500'
                    : nom?.status === 'UNREACHABLE'
                    ? 'bg-amber-400'
                    : 'bg-slate-200'
                }`}
                title={
                  nom
                    ? `${nom.name} (${nom.status})`
                    : `Threshold slot ${idx + 1}`
                }
              />
            );
          })}
        </div>
      </div>

      {/* Custodian cards grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {nominees.slice(0, 8).map((nom) => {
          const isVerified = nom.status === 'VERIFIED' && Boolean(nom.publicKeyB64);
          return (
            <div
              key={nom.id}
              className="border border-slate-200 bg-slate-50/70 rounded-md px-3 py-2.5 flex items-center gap-2.5 min-w-0"
            >
              <MonogramAvatar name={nom.name} status={nom.status} size="sm" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{nom.name}</p>
                <p
                  className={`text-[11px] font-mono truncate ${
                    isVerified
                      ? 'text-emerald-700'
                      : nom.status === 'UNREACHABLE'
                      ? 'text-red-700'
                      : 'text-amber-700'
                  }`}
                >
                  {isVerified
                    ? `Key ${nom.publicKeyFingerprint?.slice(0, 8) ?? 'Active'}`
                    : nom.status === 'UNREACHABLE'
                    ? 'Unreachable'
                    : 'Pending Key'}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Crisp 8-Stage Enterprise Escalation Stepper for Policy Cards & Claim Portal.
 */
const TIMELINE_STAGES: Array<{
  key: PolicyState;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'ACTIVE', label: 'Active', icon: ShieldCheck },
  { key: 'ALERT_1_SENT', label: 'Alert 1', icon: Bell },
  { key: 'ALERT_2_SENT', label: 'Alert 2', icon: BellRing },
  { key: 'ALERT_3_SENT', label: 'Alert 3', icon: AlertOctagon },
  { key: 'NOMINEE_TRIGGERED', label: 'Alert 4', icon: Users },
  { key: 'CLAIM_UNDER_REVIEW', label: 'Quorum', icon: Scale },
  { key: 'VETO_COOLING_WINDOW', label: 'Veto', icon: Hourglass },
  { key: 'RELEASED', label: 'Released', icon: Unlock },
];

export function EscalationTimelineTrack({ policy }: { policy: ReleasePolicyRecord }) {
  const currentIdx = Math.max(
    0,
    TIMELINE_STAGES.findIndex((s) => s.key === policy.state)
  );
  const progressPct = (currentIdx / (TIMELINE_STAGES.length - 1)) * 100;

  const dayOffsets = [
    'Day 0',
    `+${policy.inactivityDays}d`,
    `+${policy.inactivityDays + policy.alertIntervalDays}d`,
    `+${policy.inactivityDays + 2 * policy.alertIntervalDays}d`,
    `+${policy.inactivityDays + 3 * policy.alertIntervalDays}d`,
    'K-of-N',
    `+${policy.vetoWindowDays}d`,
    'Final',
  ];

  const isAlertStage =
    policy.state === 'ALERT_3_SENT' ||
    policy.state === 'NOMINEE_TRIGGERED' ||
    policy.state === 'VETO_COOLING_WINDOW';

  const trackFillColor =
    policy.state === 'RELEASED'
      ? 'bg-emerald-600'
      : isAlertStage
      ? 'bg-red-600'
      : 'bg-blue-600';

  return (
    <div className="relative pt-1">
      {/* Hairline connector track */}
      <div
        aria-hidden="true"
        className="hidden sm:block absolute top-5 left-[6%] right-[6%] h-0.5 bg-slate-200"
      />
      <motion.div
        aria-hidden="true"
        className={`hidden sm:block absolute top-5 left-[6%] h-0.5 ${trackFillColor} origin-left`}
        initial={{ width: 0 }}
        animate={{ width: `${progressPct * 0.88}%` }}
        transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
      />

      <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 relative z-10">
        {TIMELINE_STAGES.map((stage, idx) => {
          const Icon = stage.icon;
          const isCompleted = idx < currentIdx;
          const isCurrent = idx === currentIdx;

          const isDanger =
            isCurrent &&
            (stage.key === 'ALERT_3_SENT' ||
              stage.key === 'NOMINEE_TRIGGERED' ||
              stage.key === 'VETO_COOLING_WINDOW');

          const isReleased = isCurrent && stage.key === 'RELEASED';

          return (
            <div key={stage.key} className="flex flex-col items-center text-center gap-1.5">
              <div
                className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors ${
                  isReleased
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : isDanger
                    ? 'bg-red-600 border-red-600 text-white'
                    : isCurrent
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : isCompleted
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-slate-300 text-slate-400'
                }`}
              >
                {isCompleted ? (
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </div>
              <div className="space-y-0.5">
                <p
                  className={`text-[11px] font-medium leading-tight ${
                    isCurrent
                      ? 'text-slate-900 font-semibold'
                      : isCompleted
                      ? 'text-slate-700'
                      : 'text-slate-500'
                  }`}
                >
                  {stage.label}
                </p>
                <p className="text-[10px] font-mono tabular-nums text-slate-500">
                  {dayOffsets[idx]}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Clean White Shamir Key-Split Visualization for ItemInspectorModal (Security / Ciphertext Tab).
 */
export function ShamirKeySplitVisual({
  shares,
  nominees,
}: {
  shares: NomineeKeyShare[];
  nominees: NomineeRecord[];
}) {
  if (shares.length === 0) {
    return (
      <div className="border border-slate-200 bg-slate-50 rounded-md p-4 flex items-center gap-3 text-xs text-slate-600">
        <Lock className="w-4 h-4 text-slate-700 shrink-0" />
        <span>
          This record is currently encrypted exclusively with your Master Vault Key. Link it to a Release Policy to distribute Shamir threshold shares across nominees.
        </span>
      </div>
    );
  }

  const thresholdK = shares[0].thresholdK;
  const totalShares = shares[0].totalShares;

  return (
    <div className="border border-slate-200 bg-slate-50/70 rounded-md p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-900 flex items-center gap-2">
          <KeyRound className="w-3.5 h-3.5 text-blue-700" />
          256-Bit DEK Shamir Key Distribution
        </span>
        <span className="font-mono text-blue-700 font-semibold tabular-nums">
          Threshold K={thresholdK} of N={totalShares} Shares
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
        <div className="md:col-span-3 border border-slate-200 bg-white rounded-md p-3 text-center space-y-1">
          <FileKey2 className="w-4 h-4 text-slate-900 mx-auto" />
          <p className="text-xs font-semibold text-slate-900">Record DEK</p>
          <p className="text-[10px] font-mono text-slate-500">AES-256-GCM</p>
        </div>

        <div className="md:col-span-2 flex flex-col items-center justify-center text-center py-1">
          <span className="text-[10px] font-mono font-semibold text-blue-700">GF(2⁸)</span>
          <div className="w-full h-px bg-slate-300 my-1" />
          <span className="text-[10px] font-mono text-slate-500">
            {thresholdK}-of-{totalShares}
          </span>
        </div>

        <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {shares.map((s) => {
            const nom = nominees.find((n) => n.id === s.nomineeId);
            return (
              <div
                key={s.id}
                className="border border-slate-200 bg-white rounded-md px-3 py-2 flex items-center gap-2.5 min-w-0"
              >
                <MonogramAvatar
                  name={nom?.name ?? 'N'}
                  status={nom?.status ?? 'VERIFIED'}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 truncate">
                    #{s.shareIndex} · {nom?.name ?? s.nomineeId}
                  </p>
                  <p className="text-[10px] font-mono text-slate-500 truncate">
                    RSA-OAEP · {s.encryptedShareHex.slice(0, 14)}…
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Clean Quorum Progress Meter for Claim Voting.
 */
export function QuorumProgressMeter({
  approvedCount,
  requiredK,
  totalVerified,
}: {
  approvedCount: number;
  requiredK: number;
  totalVerified: number;
}) {
  const pct = Math.min(100, Math.round((approvedCount / Math.max(1, requiredK)) * 100));
  const reached = approvedCount >= requiredK && requiredK > 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-800 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
          Share Quorum Progress
        </span>
        <span
          className={`font-mono tabular-nums font-medium ${
            reached ? 'text-emerald-700 font-semibold' : 'text-blue-700'
          }`}
        >
          {approvedCount} / {requiredK} required shares ({totalVerified} verified)
          {approvedCount < requiredK
            ? ` — ${requiredK - approvedCount} more needed`
            : ' — Quorum Reached'}
        </span>
      </div>
      <div className="h-2.5 bg-slate-100 border border-slate-200 rounded-full overflow-hidden">
        <motion.div
          className={`h-full rounded-full ${reached ? 'bg-emerald-600' : 'bg-blue-600'}`}
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.4, ease: EASE_OUT_EXPO }}
        />
      </div>
    </div>
  );
}
