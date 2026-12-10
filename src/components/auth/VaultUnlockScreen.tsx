import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { DEMO_MASTER_PASSPHRASE } from '../../store/repository';
import type { UserProfile } from '../../types/vault';
import { evaluatePassphraseStrength } from '../../utils/visualMetrics';
import {
  AeternaLogo,
  CryptoArchitectureFlow,
  EASE_OUT_EXPO,
  MonogramAvatar,
} from '../visuals/VaultInfographics';

interface VaultUnlockScreenProps {
  existingUser: UserProfile | null;
  authUser: { displayName: string | null; email: string | null } | null;
  authError: string | null;
  syncError: string | null;
  onSignInWithGoogle: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onUnlockExisting: (passphrase: string) => Promise<void>;
  onCreateVault: (params: {
    fullName: string;
    email: string;
    phone: string;
    passphrase: string;
  }) => Promise<void>;
  onLoadDemoPersona: () => Promise<void>;
  onResetVault: () => Promise<void>;
  onOpenAboutGuide?: () => void;
}

const ARCHITECTURE_PILLARS = [
  {
    icon: Lock,
    title: 'Client-Side AES-256-GCM',
    body: 'Unique 256-bit key and random 12-byte IV per record. Plaintext never leaves your browser.',
  },
  {
    icon: KeyRound,
    title: 'Shamir Threshold Custody',
    body: 'Record keys split in GF(2⁸) and wrap with each custodian’s RSA-OAEP public key. Fewer than K shares reveal nothing.',
  },
  {
    icon: Clock,
    title: '4-Alert Escalation & Veto',
    body: 'Three owner warnings precede custodian notification. Any check-in during alerts or the veto window cancels release.',
  },
  {
    icon: GitBranch,
    title: 'Conditional Asset Routing',
    body: 'Assign deeds to specific trustees, final instructions to external contacts, or letters to one-time links.',
  },
];

export function VaultUnlockScreen({
  existingUser,
  authUser,
  authError,
  syncError,
  onSignInWithGoogle,
  onSignOut,
  onUnlockExisting,
  onCreateVault,
  onLoadDemoPersona,
  onResetVault,
  onOpenAboutGuide,
}: VaultUnlockScreenProps) {
  const [mode, setMode] = useState<'unlock' | 'create'>(existingUser ? 'unlock' : 'create');
  const [fullName, setFullName] = useState(authUser?.displayName ?? '');
  const [email, setEmail] = useState(authUser?.email ?? '');
  const [phone, setPhone] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(existingUser ? 'unlock' : 'create');
  }, [existingUser]);

  useEffect(() => {
    if (authUser) {
      if (authUser.displayName && !fullName) setFullName(authUser.displayName);
      if (authUser.email && !email) setEmail(authUser.email);
    }
  }, [authUser, fullName, email]);

  const strength = useMemo(() => evaluatePassphraseStrength(passphrase), [passphrase]);

  const strengthBarColor =
    strength.score === 4
      ? 'bg-emerald-600'
      : strength.score === 3
      ? 'bg-blue-600'
      : strength.score === 2
      ? 'bg-amber-500'
      : 'bg-red-500';

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passphrase.trim()) {
      setError('Enter your master passphrase to derive the vault key.');
      return;
    }
    setBusyLabel('Deriving Master Key via PBKDF2-SHA256 (600,000 iterations)...');
    try {
      await onUnlockExisting(passphrase);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock vault.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fullName.trim() || !email.trim()) {
      setError('Full name and email address are required.');
      return;
    }
    if (passphrase.length < 10) {
      setError('Master passphrase must be at least 10 characters.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError('Passphrases do not match.');
      return;
    }
    setBusyLabel('Generating 256-bit Master Vault Key & RSA-OAEP Identity...');
    try {
      await onCreateVault({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || '+1 (555) 010-0000',
        passphrase,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize vault.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleLoadDemo = async () => {
    setError(null);
    setBusyLabel('Generating RSA-OAEP Keys, AES-256-GCM Records & Shamir Shares...');
    try {
      await onLoadDemoPersona();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open sample vault.');
    } finally {
      setBusyLabel(null);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <AeternaLogo className="w-7 h-7 shrink-0" />
          <span className="font-semibold text-base tracking-tight text-slate-900 font-[var(--font-display)]">
            Aeterna Vault
          </span>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-xs text-slate-500 font-mono hidden md:block whitespace-nowrap">
            AES-256-GCM · PBKDF2-SHA256 (600k) · Shamir GF(2⁸)
          </div>
          {onOpenAboutGuide && (
            <button
              type="button"
              onClick={onOpenAboutGuide}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              About &amp; User Guide
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        {/* Left Institutional Overview & Cryptographic Schematic */}
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
          className="lg:col-span-6 space-y-6"
        >
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
              Private Estate &amp; Legacy Custody
            </p>
            <h1 className="text-2xl sm:text-3xl lg:text-[34px] font-semibold tracking-tight text-slate-950 leading-[1.18]">
              Safeguard deeds, wills, keys, and final letters with quorum release.
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed max-w-xl">
              Every credential, legal document, and private letter is encrypted inside your browser before storage. Prolonged inactivity initiates a structured escalation and Shamir threshold review, protected by an Owner Veto cooling-off window.
            </p>
          </div>

          <CryptoArchitectureFlow />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            {ARCHITECTURE_PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div key={pillar.title} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-4 h-4 text-slate-700" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="text-xs sm:text-sm font-semibold text-slate-900">
                      {pillar.title}
                    </h2>
                    <p className="text-xs text-slate-600 leading-relaxed">{pillar.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </motion.section>

        {/* Right Unlock / Create Form Card + Sample Workspace Launcher */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.05, ease: EASE_OUT_EXPO }}
          className="lg:col-span-6 space-y-4"
        >
          <div className="border border-slate-200 bg-white rounded-lg p-6 lg:p-8 shadow-[0_1px_3px_rgba(15,23,42,0.06),0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
            {/* Multi-Device Google Account Sign-In Bar */}
            {authUser ? (
              <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {authUser.displayName || authUser.email}
                  </p>
                  {authUser.email && (
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {authUser.email}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  disabled={Boolean(busyLabel)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="space-y-3 pb-4 border-b border-slate-200">
                <div className="space-y-0.5">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Sign in for multi-device access
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sign in with Google to access and manage your encrypted vault across any device.
                  </p>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  disabled={Boolean(busyLabel)}
                  onClick={async () => {
                    setError(null);
                    setBusyLabel('Connecting Google account...');
                    try {
                      await onSignInWithGoogle();
                    } finally {
                      setBusyLabel(null);
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                  Continue with Google
                </motion.button>
              </div>
            )}

            {(authError || syncError) && (
              <p
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex items-center gap-2"
              >
                <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>{authError || syncError}</span>
              </p>
            )}

            {existingUser && (
              <div
                role="tablist"
                aria-label="Vault access mode"
                className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200/80 rounded-md"
              >
                {(
                  [
                    { id: 'unlock', label: 'Unlock Existing Vault' },
                    { id: 'create', label: 'Create New Vault' },
                  ] as const
                ).map((tab) => {
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => {
                        setMode(tab.id);
                        setError(null);
                      }}
                      className={`relative flex-1 py-2 px-3 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="unlock-mode-tab"
                          transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                          className="absolute inset-0 bg-white rounded shadow-xs border border-slate-200/70"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {mode === 'unlock' && existingUser ? (
                <motion.form
                  key="unlock-form"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                  onSubmit={handleUnlockSubmit}
                  className="space-y-5"
                >
                  <div className="flex items-start gap-3.5">
                    <MonogramAvatar name={existingUser.fullName} status="OWNER" size="lg" />
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-blue-700">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{authUser ? 'Encrypted Vault Ready' : 'Local Encrypted Vault Ready'}</span>
                      </div>
                      <h2 className="text-xl font-semibold text-slate-950 truncate">
                        Unlock {existingUser.fullName}&apos;s Vault
                      </h2>
                      <p className="text-xs text-slate-500 font-mono truncate">
                        {existingUser.email} · {existingUser.pbkdf2Iterations.toLocaleString()} PBKDF2 rounds
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="unlock-passphrase" className="block text-xs font-medium text-slate-700">
                      Master Vault Passphrase
                    </label>
                    <div className="relative">
                      <input
                        id="unlock-passphrase"
                        type={showPass ? 'text' : 'password'}
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder="Enter your master passphrase"
                        autoComplete="current-password"
                        className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex items-center gap-2"
                    >
                      <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
                      <span>{error}</span>
                    </p>
                  )}

                  {busyLabel && (
                    <p className="text-xs text-blue-700 font-mono flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      <span>{busyLabel}</span>
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <motion.button
                      type="submit"
                      whileTap={{ scale: 0.985 }}
                      disabled={Boolean(busyLabel)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <KeyRound className="w-4 h-4" aria-hidden="true" />
                      Decrypt &amp; Unlock Vault
                    </motion.button>
                    <button
                      type="button"
                      onClick={onResetVault}
                      disabled={Boolean(busyLabel)}
                      className="text-xs text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                    >
                      {authUser ? 'Reset Account Vault' : 'Clear Local Vault'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Signing in automatically records an owner liveness check-in and resets active inactivity alerts.
                  </p>
                </motion.form>
              ) : (
                <motion.form
                  key="create-form"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                  onSubmit={handleCreateSubmit}
                  className="space-y-4"
                >
                  <div className="space-y-1">
                    <h2 className="text-xl font-semibold text-slate-950">
                      Create Master Vault
                    </h2>
                    <p className="text-xs text-slate-500">
                      Your passphrase derives the Key Encryption Key locally and is never stored.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="create-name" className="block text-xs font-medium text-slate-700">
                        Full Legal Name
                      </label>
                      <input
                        id="create-name"
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Jordan Rivera"
                        className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="create-email" className="block text-xs font-medium text-slate-700">
                        Primary Alert Email
                      </label>
                      <input
                        id="create-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="jordan@example.com"
                        className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="create-phone" className="block text-xs font-medium text-slate-700">
                      SMS / WhatsApp Backup Phone
                    </label>
                    <input
                      id="create-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 (415) 555-0199"
                      className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="create-passphrase" className="block text-xs font-medium text-slate-700">
                        Master Passphrase (min 10 chars)
                      </label>
                      <input
                        id="create-passphrase"
                        type={showPass ? 'text' : 'password'}
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder="Strong unique passphrase"
                        autoComplete="new-password"
                        className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="confirm-passphrase" className="block text-xs font-medium text-slate-700">
                        Confirm Passphrase
                      </label>
                      <input
                        id="confirm-passphrase"
                        type={showPass ? 'text' : 'password'}
                        value={confirmPassphrase}
                        onChange={(e) => setConfirmPassphrase(e.target.value)}
                        placeholder="Repeat passphrase"
                        autoComplete="new-password"
                        className="w-full bg-white border border-slate-300 rounded-md px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                      />
                    </div>
                  </div>

                  {/* Live Entropy Strength Meter */}
                  <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 font-medium">Passphrase Strength</span>
                      <span className="font-mono tabular-nums text-slate-700">
                        {strength.label}
                        {strength.entropyBits > 0 ? ` · ~${strength.entropyBits} bits` : ''}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((seg) => (
                        <div
                          key={seg}
                          className="h-1.5 rounded-full bg-slate-200 overflow-hidden"
                        >
                          <motion.div
                            initial={false}
                            animate={{
                              scaleX: strength.score >= seg ? 1 : 0,
                            }}
                            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                            style={{ transformOrigin: 'left center' }}
                            className={`h-full w-full rounded-full ${strengthBarColor}`}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span className={`inline-flex items-center gap-1 ${strength.hasLength ? 'text-emerald-700 font-medium' : ''}`}>
                        <Check className="w-3 h-3" aria-hidden="true" />
                        10+ chars
                      </span>
                      <span className={`inline-flex items-center gap-1 ${strength.hasMixedCase ? 'text-emerald-700 font-medium' : ''}`}>
                        <Check className="w-3 h-3" aria-hidden="true" />
                        Upper &amp; lower
                      </span>
                      <span className={`inline-flex items-center gap-1 ${strength.hasNumberOrSymbol ? 'text-emerald-700 font-medium' : ''}`}>
                        <Check className="w-3 h-3" aria-hidden="true" />
                        Number or symbol
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      id="toggle-show-pass"
                      type="checkbox"
                      checked={showPass}
                      onChange={(e) => setShowPass(e.target.checked)}
                      className="rounded border-slate-300 bg-white accent-slate-900"
                    />
                    <label htmlFor="toggle-show-pass" className="text-xs text-slate-600">
                      Show passphrase characters
                    </label>
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 flex items-center gap-2"
                    >
                      <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
                      <span>{error}</span>
                    </p>
                  )}

                  {busyLabel && (
                    <p className="text-xs text-blue-700 font-mono flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      <span>{busyLabel}</span>
                    </p>
                  )}

                  <motion.button
                    type="submit"
                    whileTap={{ scale: 0.985 }}
                    disabled={Boolean(busyLabel)}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    Initialize Zero-Knowledge Vault
                  </motion.button>
                </motion.form>
              )}
            </AnimatePresence>
          </div>

          {/* Sample Workspace Launcher */}
          <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Inspect a Pre-Configured Estate Vault
              </h2>
              <span className="text-[11px] text-slate-500 font-mono">
                Key: {DEMO_MASTER_PASSPHRASE}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Opens Elena Vance&apos;s workspace with 6 encrypted records (including PDF deeds), 4 verified custodians, 3-of-4 Shamir shares, and the escalation timeline.
            </p>
            <motion.button
              type="button"
              whileTap={{ scale: 0.985 }}
              onClick={handleLoadDemo}
              disabled={Boolean(busyLabel)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            >
              {busyLabel ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" aria-hidden="true" />
              ) : (
                <FolderOpen className="w-4 h-4 text-slate-700" aria-hidden="true" />
              )}
              Open Sample Vault
              <ArrowRight className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            </motion.button>
          </div>
        </motion.section>
      </main>
    </div>
  );
}
