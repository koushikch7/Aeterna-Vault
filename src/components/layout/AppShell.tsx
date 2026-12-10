import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  BookOpen,
  Check,
  FileKey2,
  HeartPulse,
  Lock,
  LogOut,
  Menu,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { ActivePersona, AppSection, NomineeRecord, ReleasePolicyRecord, UserProfile } from '../../types/vault';
import { formatShortDate } from '../../utils/formatters';
import { AeternaLogo, EASE_OUT_EXPO, MonogramAvatar } from '../visuals/VaultInfographics';

interface AppShellProps {
  user: UserProfile;
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  activePersona: ActivePersona;
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  unreadNotificationsCount: number;
  nowMs: number;
  simulatedClockOffsetDays: number;
  onOwnerCheckInOrVeto: (isVeto: boolean) => void;
  onLockVault: () => void;
  onSignOut?: () => void;
  onSwitchToOwner: () => void;
  children: React.ReactNode;
}

const SECTION_META: Record<AppSection, { label: string; breadcrumb: string }> = {
  vault: { label: 'Encrypted Vault', breadcrumb: 'Vault / Encrypted Assets' },
  nominees: { label: 'Nominees', breadcrumb: 'Custody / Nominee Registry' },
  policies: { label: 'Release Policies', breadcrumb: 'Governance / Release Policies' },
  claims: { label: 'Claim Portal', breadcrumb: 'Escalation / Claim & Legacy Portal' },
  audit: { label: 'Audit & Outbox', breadcrumb: 'Verification / Audit Trail & Outbox' },
  about: { label: 'About & Guide', breadcrumb: 'Handbook / About Aeterna Vault & User Guide' },
};

export function AppShell({
  user,
  activeSection,
  onSelectSection,
  activePersona,
  nominees,
  policies,
  unreadNotificationsCount,
  nowMs,
  simulatedClockOffsetDays,
  onOwnerCheckInOrVeto,
  onLockVault,
  onSignOut,
  onSwitchToOwner,
  children,
}: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [justCheckedIn, setJustCheckedIn] = useState(false);

  const hasEscalatingOrVetoPolicy = policies.some(
    (p) =>
      p.state === 'ALERT_1_SENT' ||
      p.state === 'ALERT_2_SENT' ||
      p.state === 'ALERT_3_SENT' ||
      p.state === 'NOMINEE_TRIGGERED' ||
      p.state === 'CLAIM_UNDER_REVIEW' ||
      p.state === 'VETO_COOLING_WINDOW'
  );

  const activeNominee =
    activePersona.kind === 'NOMINEE'
      ? nominees.find((n) => n.id === activePersona.nomineeId)
      : null;

  const navItems: Array<{
    id: AppSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'vault', label: 'Vault', icon: FileKey2 },
    { id: 'nominees', label: 'Nominees', icon: Users, count: nominees.length },
    { id: 'policies', label: 'Release Policies', icon: SlidersHorizontal, count: policies.length },
    { id: 'claims', label: 'Claim Portal', icon: Scale },
    {
      id: 'audit',
      label: 'Audit & Outbox',
      icon: Bell,
      count: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
    },
    { id: 'about', label: 'About & Guide', icon: BookOpen },
  ];

  const handleNavClick = (id: AppSection) => {
    onSelectSection(id);
    setMobileNavOpen(false);
  };

  const handleCheckInClick = (isVeto: boolean) => {
    onOwnerCheckInOrVeto(isVeto);
    setJustCheckedIn(true);
    setTimeout(() => setJustCheckedIn(false), 1600);
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:sticky lg:top-0 lg:h-screen border-r border-slate-200 bg-slate-50 shrink-0">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200">
          <AeternaLogo className="w-6 h-6 shrink-0" />
          <span className="font-semibold text-base tracking-tight text-slate-900 whitespace-nowrap font-[var(--font-display)]">
            Aeterna Vault
          </span>
        </div>

        <nav aria-label="Primary Navigation" className="flex-1 px-3 py-5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="desktop-sidebar-active"
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                    className="absolute inset-0 rounded-md bg-white border border-slate-200 shadow-2xs"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5">
                  <Icon
                    className={`w-4 h-4 transition-colors ${
                      isActive ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  {item.label}
                </span>
                {item.count !== undefined && (
                  <span
                    className={`relative z-10 text-xs font-mono tabular-nums ${
                      isActive ? 'text-blue-700 font-semibold' : 'text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3 pb-16 bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <MonogramAvatar name={user.fullName} status="OWNER" size="md" />
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
              <p className="text-[11px] text-slate-500 truncate font-mono">{user.email}</p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                Check-in: {formatShortDate(user.lastCheckInAt)}
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.985 }}
              onClick={onLockVault}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Lock Vault
            </motion.button>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      <AnimatePresence>
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px]"
              onClick={() => setMobileNavOpen(false)}
              aria-hidden="true"
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              className="relative z-10 w-64 max-w-[82vw] bg-slate-50 border-r border-slate-200 flex flex-col shadow-xl"
            >
              <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 bg-white">
                <span className="flex items-center gap-2 font-semibold text-base text-slate-900">
                  <AeternaLogo className="w-5 h-5" />
                  Aeterna Vault
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav aria-label="Mobile Navigation" className="flex-1 px-3 py-4 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-white border border-slate-200 text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-blue-700' : 'text-slate-400'}`} />
                        {item.label}
                      </span>
                      {item.count !== undefined && (
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-slate-200 space-y-3 bg-white">
                <div className="flex items-center gap-2.5">
                  <MonogramAvatar name={user.fullName} status="OWNER" size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
                    <p className="text-[11px] font-mono text-slate-500 truncate">{user.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onLockVault}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Lock Vault
                </button>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                )}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        {/* Top Bar: Breadcrumb on left, Primary Action on right */}
        <header className="h-16 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                {SECTION_META[activeSection].breadcrumb}
              </p>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                <span className="hidden sm:inline">Vault Clock: </span>
                {formatShortDate(nowMs)}
                {simulatedClockOffsetDays > 0 ? ` (+${simulatedClockOffsetDays}d)` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activePersona.kind === 'OWNER' ? (
              hasEscalatingOrVetoPolicy ? (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={() => handleCheckInClick(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  I Am Alive — Veto &amp; Reset
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={() => handleCheckInClick(false)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {justCheckedIn ? (
                    <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <HeartPulse className="w-4 h-4" aria-hidden="true" />
                  )}
                  {justCheckedIn ? 'Checked In' : 'Check In Now'}
                </motion.button>
              )
            ) : (
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={onSwitchToOwner}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Return to Owner View
              </motion.button>
            )}
          </div>
        </header>

        {/* Active Persona Context Strip */}
        <AnimatePresence>
          {activePersona.kind !== 'OWNER' && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
              className="border-b border-amber-200 bg-amber-50 px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-center gap-2.5 text-amber-950">
                {activePersona.kind === 'NOMINEE' && activeNominee ? (
                  <>
                    <MonogramAvatar
                      name={activeNominee.name}
                      status={activeNominee.status}
                      size="sm"
                    />
                    <span>
                      Active Session: <strong>{activeNominee.name}</strong> ({activeNominee.relationship}) — Custodian Claim &amp; Legacy View
                    </span>
                  </>
                ) : (
                  <span>
                    Active Session: <strong>Public One-Time Confession Viewer</strong> (Unauthenticated External Link)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onSwitchToOwner}
                className="text-amber-800 font-medium underline hover:text-amber-950 cursor-pointer whitespace-nowrap"
              >
                Switch back to Vault Owner
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 pb-24 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
