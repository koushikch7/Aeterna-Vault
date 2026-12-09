import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  FastForward,
  Globe,
  RotateCcw,
  Shield,
  Users,
} from 'lucide-react';
import type {
  ActivePersona,
  NomineeRecord,
  NotificationMessage,
  ReleasePolicyRecord,
} from '../../types/vault';
import { formatShortDate, getPolicyStateMeta } from '../../utils/formatters';
import { EASE_OUT_EXPO, MonogramAvatar } from '../visuals/VaultInfographics';

interface TimeMachineDrawerProps {
  nowMs: number;
  simulatedClockOffsetDays: number;
  activePersona: ActivePersona;
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  notifications: NotificationMessage[];
  onAdvanceDays: (days: number) => void;
  onResetClock: () => void;
  onSelectPersona: (persona: ActivePersona) => void;
  onOpenOutbox: () => void;
}

export function TimeMachineDrawer({
  nowMs,
  simulatedClockOffsetDays,
  activePersona,
  nominees,
  policies,
  notifications,
  onAdvanceDays,
  onResetClock,
  onSelectPersona,
  onOpenOutbox,
}: TimeMachineDrawerProps) {
  const [expanded, setExpanded] = useState(false);

  const activePersonaLabel =
    activePersona.kind === 'OWNER'
      ? 'Vault Owner'
      : activePersona.kind === 'PUBLIC_VIEWER'
      ? 'Public Link Viewer'
      : nominees.find((n) => n.id === activePersona.nomineeId)?.name ?? 'Nominee';

  return (
    <section
      aria-label="Escalation Time-Machine and Persona Switcher"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
    >
      {/* Collapsed Header Bar (always compact <= 44px) */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-11 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-2.5 text-xs font-semibold text-slate-900 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Clock className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
          <span>Escalation Time-Machine</span>
          <span className="hidden sm:inline text-slate-500 font-normal font-mono tabular-nums">
            · {formatShortDate(nowMs)}
            {simulatedClockOffsetDays > 0 ? ` (+${simulatedClockOffsetDays}d)` : ''}
          </span>
          <span className="hidden md:inline text-slate-500 font-normal">
            · Session: {activePersonaLabel}
          </span>
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => onAdvanceDays(7)}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-medium rounded border border-slate-300 bg-white text-slate-700 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            +7d
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => onAdvanceDays(30)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-medium rounded border border-slate-300 bg-white text-slate-700 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            +30d
          </motion.button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2.5 py-1 text-[11px] font-medium rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            {expanded ? 'Hide Drawer' : 'Open Inspector'}
          </button>
        </div>
      </div>

      {/* Expanded Time-Machine Panel */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="time-machine-body"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
            className="border-t border-slate-200 bg-slate-50 px-4 sm:px-6 py-4 max-h-[60vh] overflow-y-auto"
          >
            <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Clock Controls */}
              <div className="lg:col-span-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <FastForward className="w-3.5 h-3.5 text-blue-700" />
                    Fast-Forward Inactivity Clock
                  </h2>
                  <button
                    type="button"
                    onClick={onResetClock}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Clock
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[1, 7, 30, 90].map((d) => (
                    <motion.button
                      key={d}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => onAdvanceDays(d)}
                      className="py-2 px-2 text-xs font-mono font-medium rounded border border-slate-300 bg-white text-slate-900 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer"
                    >
                      +{d}d
                    </motion.button>
                  ))}
                </div>
                <div className="space-y-1 pt-1">
                  {policies.map((p) => {
                    const meta = getPolicyStateMeta(p.state);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between text-[11px] gap-2"
                      >
                        <span className="text-slate-600 truncate">{p.name}</span>
                        <span className={`font-mono font-semibold shrink-0 ${meta.textColorClass}`}>
                          {meta.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Persona Session Switcher */}
              <div className="lg:col-span-4 space-y-3">
                <h2 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-700" />
                  Switch Active Browser Persona
                </h2>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectPersona({ kind: 'OWNER' })}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border transition-colors cursor-pointer ${
                      activePersona.kind === 'OWNER'
                        ? 'border-blue-600 bg-blue-50 text-blue-950 font-semibold'
                        : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    <Shield className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                    Vault Owner
                  </button>
                  {nominees.map((nom, idx) => {
                    const isActive =
                      activePersona.kind === 'NOMINEE' && activePersona.nomineeId === nom.id;
                    return (
                      <button
                        key={nom.id}
                        type="button"
                        onClick={() => onSelectPersona({ kind: 'NOMINEE', nomineeId: nom.id })}
                        className={`inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 text-xs rounded border transition-colors cursor-pointer ${
                          isActive
                            ? 'border-blue-600 bg-blue-50 text-blue-950 font-semibold'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                        }`}
                      >
                        <MonogramAvatar name={nom.name} status={nom.status} size="sm" />
                        <span>
                          Nominee {idx + 1}: {nom.name.split(' ')[0]}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => onSelectPersona({ kind: 'PUBLIC_VIEWER' })}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border transition-colors cursor-pointer ${
                      activePersona.kind === 'PUBLIC_VIEWER'
                        ? 'border-blue-600 bg-blue-50 text-blue-950 font-semibold'
                        : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    Public Link Viewer
                  </button>
                </div>
              </div>

              {/* Latest Outbox Preview */}
              <div className="lg:col-span-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Recent Outbox Dispatches ({notifications.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenOutbox();
                      setExpanded(false);
                    }}
                    className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    View Full Outbox
                  </button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No alerts dispatched yet. Advance the clock to trigger Alerts 1–4.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {notifications.slice(0, 4).map((n) => (
                      <div
                        key={n.id}
                        className="text-[11px] bg-white border border-slate-200 rounded px-2.5 py-1.5"
                      >
                        <p className="font-medium text-slate-900 truncate">{n.subject}</p>
                        <p className="text-slate-500 font-mono truncate">
                          {n.channels.join('/')} → {n.recipientName}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
