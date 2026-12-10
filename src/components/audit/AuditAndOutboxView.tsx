import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertOctagon,
  Bell,
  CheckCircle2,
  Download,
  Link2,
  Mail,
  MessageCircle,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  generateFamilyCustodyBriefing,
  verifyAuditChain,
  type AuditChainVerificationResult,
} from '../../crypto/auditVerifier';
import type {
  AuditLogEntry,
  NomineeRecord,
  NotificationMessage,
  ReleasePolicyRecord,
  UserProfile,
} from '../../types/vault';
import { formatDateTime } from '../../utils/formatters';
import { EASE_OUT_EXPO } from '../visuals/VaultInfographics';

interface AuditAndOutboxViewProps {
  user: UserProfile;
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  vaultItemsCount: number;
  auditLogs: AuditLogEntry[];
  notifications: NotificationMessage[];
}

export function AuditAndOutboxView({
  user,
  nominees,
  policies,
  vaultItemsCount,
  auditLogs,
  notifications,
}: AuditAndOutboxViewProps) {
  const [tab, setTab] = useState<'outbox' | 'audit'>('outbox');
  const [verifying, setVerifying] = useState(false);
  const [chainProof, setChainProof] = useState<AuditChainVerificationResult | null>(null);

  const handleVerifyChain = async () => {
    setVerifying(true);
    try {
      const result = await verifyAuditChain(auditLogs);
      setChainProof(result);
    } finally {
      setVerifying(false);
    }
  };

  const handleDownloadFamilyBriefing = () => {
    const content = generateFamilyCustodyBriefing({
      user,
      nominees,
      policies,
      vaultItemsCount,
      ledgerHeadHash: auditLogs[0]?.integrityHash ?? null,
      generatedAtMs: Date.now(),
    });
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Aeterna_Family_Custody_Briefing_${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const getSeverityMeta = (severity: NotificationMessage['severity']) => {
    switch (severity) {
      case 'VETO':
        return { textClass: 'text-red-700', icon: ShieldAlert };
      case 'CRITICAL':
        return { textClass: 'text-red-700', icon: AlertOctagon };
      case 'URGENT':
        return { textClass: 'text-amber-700', icon: Bell };
      case 'WARNING':
        return { textClass: 'text-amber-700', icon: Bell };
      case 'INFO':
        return { textClass: 'text-emerald-700', icon: ShieldCheck };
    }
  };

  const renderChannelIcon = (ch: string) => {
    const upper = ch.toUpperCase();
    if (upper.includes('EMAIL')) return <Mail className="w-3 h-3 text-slate-500" aria-hidden="true" />;
    if (upper.includes('SMS')) return <Smartphone className="w-3 h-3 text-slate-500" aria-hidden="true" />;
    return <MessageCircle className="w-3 h-3 text-slate-500" aria-hidden="true" />;
  };

  const latestHash = auditLogs[0]?.integrityHash ?? null;

  return (
    <div className="space-y-7">
      <div className="border-b border-slate-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Notification Outbox &amp; Immutable Audit Trail
          </h1>
          <p className="text-sm text-slate-600">
            Inspect every dispatched Email, SMS, and WhatsApp escalation alert alongside the SHA-256 hash-chained audit ledger.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Audit and notification sections"
          className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200/80 rounded-md self-start"
        >
          {(
            [
              { id: 'outbox', label: `Notification Outbox (${notifications.length})` },
              { id: 'audit', label: `Immutable Audit Log (${auditLogs.length})` },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`relative px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="audit-view-tab"
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                    className="absolute inset-0 bg-white border border-slate-200/80 shadow-2xs rounded"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hash-Chain Integrity & Dispatch Summary Strip */}
      <div className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md border border-emerald-200 bg-emerald-50 flex items-center justify-center shrink-0">
            <Link2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">SHA-256 Audit Chain Length</p>
            <p className="font-mono text-sm font-semibold text-slate-950 tabular-nums">
              {auditLogs.length} linked entries
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md border border-blue-200 bg-blue-50 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">Latest Ledger Head Hash</p>
            <p
              title={latestHash ?? 'No entries yet'}
              className="font-mono text-xs font-semibold text-blue-700 truncate"
            >
              {latestHash ? `${latestHash.slice(0, 18)}…` : 'GENESIS'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md border border-slate-200 bg-slate-100 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4 text-slate-700" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-slate-500">Multi-Channel Dispatches</p>
            <p className="font-mono text-sm font-semibold text-slate-950 tabular-nums">
              {notifications.length} sent
            </p>
          </div>
        </div>
      </div>

      {/* Cryptographic Chain Verifier & Zero-Secret Family Custody Briefing Actions */}
      <div className="border border-slate-200 bg-slate-50/70 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs min-w-0">
          {chainProof ? (
            chainProof.valid ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                Cryptographic Proof Verified: all {chainProof.verifiedCount}/{chainProof.totalChecked} SHA-256 ledger links are intact from genesis.
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                Integrity mismatch detected at entry {chainProof.brokenEntryId} (position #{(chainProof.brokenChronologicalIndex ?? 0) + 1}).
              </span>
            )
          ) : (
            <span className="text-slate-600">
              Independently verify every SHA-256 audit link in-browser or download a zero-secret Family Custody Briefing for your physical estate folder.
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleVerifyChain()}
            disabled={verifying}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            {verifying ? 'Verifying Chain…' : 'Verify SHA-256 Chain'}
          </button>
          <button
            type="button"
            onClick={handleDownloadFamilyBriefing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download Family Custody Card
          </button>
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {tab === 'outbox' ? (
          <motion.div
            key="outbox-panel"
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
          >
            {notifications.length === 0 ? (
              <div className="border border-slate-200 bg-slate-50/50 rounded-lg p-12 text-center space-y-2">
                <Bell className="w-7 h-7 text-slate-400 mx-auto" />
                <h2 className="text-base font-semibold text-slate-900">No alerts dispatched yet</h2>
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  All policies are currently healthy. Fast-forward the simulated clock in the Escalation Time-Machine Drawer to trigger Alerts 1–4 and inspect dispatches here.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg divide-y divide-slate-200">
                {notifications.map((msg, idx) => {
                  const sev = getSeverityMeta(msg.severity);
                  const SevIcon = sev.icon;
                  return (
                    <motion.div
                      key={msg.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.16,
                        delay: Math.min(idx * 0.02, 0.12),
                        ease: EASE_OUT_EXPO,
                      }}
                      className="p-5 space-y-2 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center gap-1.5 font-mono font-semibold ${sev.textClass}`}>
                            <SevIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            {msg.alertStep ? `ALERT ${msg.alertStep}` : msg.severity}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1.5 font-mono text-slate-600">
                            {msg.channels.map((ch) => (
                              <span key={ch} className="inline-flex items-center gap-1">
                                {renderChannelIcon(ch)}
                                {ch}
                              </span>
                            ))}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-slate-700 font-medium">
                            To: {msg.recipientName} ({msg.recipientAddress})
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-slate-500">
                          {formatDateTime(msg.sentAt)}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-950">{msg.subject}</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">{msg.body}</p>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="audit-panel"
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
            className="border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] rounded-lg overflow-hidden"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Timestamp</th>
                    <th className="py-3 px-3.5 font-semibold whitespace-nowrap">Actor</th>
                    <th className="py-3 px-3.5 font-semibold">Action</th>
                    <th className="py-3 px-3.5 font-semibold">Details</th>
                    <th className="py-3 px-3.5 font-semibold text-right whitespace-nowrap">Chain Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/80 align-top transition-colors">
                      <td className="py-3 px-3.5 font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(entry.timestamp)}
                      </td>
                      <td className="py-3 px-3.5 text-slate-900 whitespace-nowrap">
                        <div className="font-medium">{entry.actor}</div>
                        <div className="text-[10px] text-slate-500 font-mono">{entry.actorRole}</div>
                      </td>
                      <td className="py-3 px-3.5 font-mono text-[11px] font-medium text-blue-700 whitespace-nowrap">
                        {entry.action}
                      </td>
                      <td className="py-3 px-3.5 text-slate-700 leading-relaxed">{entry.details}</td>
                      <td
                        title={entry.integrityHash}
                        className="py-3 px-3.5 font-mono text-[11px] text-slate-600 text-right whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                          {entry.integrityHash.slice(0, 10)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
