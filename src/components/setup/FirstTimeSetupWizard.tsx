import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Server,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { AeternaLogo } from '../visuals/VaultInfographics';

export type SetupStatusData =
  | { initialized: true }
  | {
      initialized: false;
      requiresToken: boolean;
      nodeVersion: string;
      nodeOk: boolean;
      firebaseConfigured: boolean;
      tokenExpired: boolean;
      tokenLockedOut: boolean;
    };

interface ConnectionCheckResult {
  ok: boolean;
  dialect: 'mysql' | 'postgresql';
  engineVersion: string;
  tlsCipher: string;
  existingTableCount: number;
}

interface FirstTimeSetupWizardProps {
  status: Extract<SetupStatusData, { initialized: false }>;
  onSetupCompleted: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

const STEPS: Array<{
  id: WizardStep;
  num: string;
  title: string;
  subtitle: string;
}> = [
  { id: 1, num: '01', title: 'Preflight & Access', subtitle: 'Runtime checks and one-time token' },
  { id: 2, num: '02', title: 'Database Connection', subtitle: 'Oracle HeatWave, MySQL, or PostgreSQL' },
  { id: 3, num: '03', title: 'Scale Defaults', subtitle: 'Connection pool and schema initialization' },
  { id: 4, num: '04', title: 'Review & Lock', subtitle: 'Write config and permanently remove setup' },
];

export function FirstTimeSetupWizard({
  status,
  onSetupCompleted,
}: FirstTimeSetupWizardProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [setupToken, setSetupToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [tokenVerified, setTokenVerified] = useState(false);

  // Step 2: Database form state
  const [dialect, setDialect] = useState<'mysql' | 'postgresql'>('mysql');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('3306');
  const [database, setDatabase] = useState('aeterna_vault');
  const [user, setUser] = useState('aeterna_app');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [sslMode, setSslMode] = useState<'REQUIRED' | 'VERIFY_CA' | 'VERIFY_IDENTITY' | 'PREFERRED' | 'DISABLED'>('REQUIRED');
  const [sslCaPath, setSslCaPath] = useState('');
  const [adminUser, setAdminUser] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // Step 3: Scale defaults
  const [poolLimit, setPoolLimit] = useState('25');
  const [apiRateLimitPerMin, setApiRateLimitPerMin] = useState('180');
  const [appUrl, setAppUrl] = useState(() =>
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'
  );
  const [applySchema, setApplySchema] = useState(true);

  // Async states
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionResult, setConnectionResult] = useState<ConnectionCheckResult | null>(null);
  const [completionInfo, setCompletionInfo] = useState<{
    dialect: string;
    engineVersion: string;
    tlsCipher: string;
    schemaApplied: boolean;
  } | null>(null);

  const tokenBlocked = status.tokenExpired || status.tokenLockedOut;

  const handleSelectDialect = (next: 'mysql' | 'postgresql') => {
    setDialect(next);
    setPort(next === 'mysql' ? '3306' : '5432');
    setHost(next === 'mysql' ? '127.0.0.1' : 'localhost');
    setConnectionResult(null);
    setErrorMessage(null);
  };

  const payload = useMemo(
    () => ({
      dialect,
      host: host.trim(),
      port: Number(port) || (dialect === 'mysql' ? 3306 : 5432),
      database: database.trim(),
      user: user.trim(),
      password,
      adminUser: adminUser.trim() || user.trim(),
      adminPassword: adminPassword || password,
      sslMode,
      sslCaPath: sslCaPath.trim(),
      poolLimit: Number(poolLimit) || 25,
      apiRateLimitPerMin: Number(apiRateLimitPerMin) || 180,
      serverPort: 3000,
      appUrl: appUrl.trim(),
      applySchema,
    }),
    [
      dialect,
      host,
      port,
      database,
      user,
      password,
      adminUser,
      adminPassword,
      sslMode,
      sslCaPath,
      poolLimit,
      apiRateLimitPerMin,
      appUrl,
      applySchema,
    ]
  );

  const handleVerifyTokenAndContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!setupToken.trim()) {
      setErrorMessage('Enter the one-time setup token printed in your server console.');
      return;
    }

    setBusyLabel('Verifying one-time bootstrap token...');
    try {
      const res = await fetch('/api/setup/verify-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Setup-Token': setupToken.trim(),
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to verify setup token.');
      }
      setTokenVerified(true);
      setStep(2);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to verify setup token.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleTestConnection = async () => {
    setErrorMessage(null);
    setConnectionResult(null);
    setBusyLabel('Testing TLS database handshake...');
    try {
      const res = await fetch('/api/setup/test-connection', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Setup-Token': setupToken.trim(),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Database connection test failed.');
      }
      setConnectionResult(data as ConnectionCheckResult);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Database connection test failed.');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleContinueFromDatabase = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!host.trim() || !database.trim() || !user.trim() || !password) {
      setErrorMessage('Complete host, database name, username, and password before continuing.');
      return;
    }
    setStep(3);
  };

  const handleCompleteSetup = async () => {
    setErrorMessage(null);
    setBusyLabel('Writing .env (0600), initializing schema, and sealing setup...');
    try {
      const res = await fetch('/api/setup/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Setup-Token': setupToken.trim(),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to complete initial installation.');
      }
      setCompletionInfo({
        dialect: data.dialect || dialect,
        engineVersion: data.engineVersion || 'Connected',
        tlsCipher: data.tlsCipher || 'Encrypted',
        schemaApplied: Boolean(data.schemaApplied),
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to complete installation.');
    } finally {
      setBusyLabel(null);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Clean 3-Zone Enterprise Top Bar */}
      <header className="border-b border-slate-200 px-6 lg:px-10 h-16 flex items-center justify-between gap-8 shrink-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <AeternaLogo className="w-7 h-7" />
          <span className="font-semibold text-base tracking-tight text-slate-900 whitespace-nowrap">
            Aeterna Vault
          </span>
        </div>

        <div className="hidden md:flex items-center gap-3 text-xs text-slate-500 whitespace-nowrap">
          <span>First-Time Installation Wizard</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">Step {step} of 4</span>
        </div>

        <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">One-Time Setup</span>
      </header>

      {/* Main 2-Column Enterprise Installer Layout */}
      <div className="flex-1 flex flex-col lg:flex-row max-w-7xl w-full mx-auto">
        {/* Left Step Rail */}
        <aside className="lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60 px-6 py-8">
          <p className="text-xs font-medium text-slate-500 mb-6">Installation Steps</p>
          <nav className="space-y-2" aria-label="Setup steps">
            {STEPS.map((item) => {
              const isActive = step === item.id;
              const isCompleted = step > item.id || Boolean(completionInfo);

              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!isCompleted && !isActive}
                  onClick={() => {
                    if (isCompleted && !completionInfo) {
                      setStep(item.id);
                      setErrorMessage(null);
                    }
                  }}
                  className={`w-full text-left px-3.5 py-3 rounded-lg transition-colors flex items-start gap-3 ${
                    isActive
                      ? 'bg-white border border-slate-200 text-slate-900'
                      : isCompleted
                      ? 'text-slate-700 hover:bg-slate-100/80'
                      : 'text-slate-400 cursor-default'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-md text-xs font-mono tabular-nums flex items-center justify-center shrink-0 mt-0.5 ${
                      isCompleted
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : isActive
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-500 border border-slate-200'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3.5 h-3.5" /> : item.num}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-tight">{item.title}</span>
                    <span className="block text-xs text-slate-500 mt-0.5 leading-snug">
                      {item.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="mt-10 pt-6 border-t border-slate-200 text-xs text-slate-500 space-y-2 leading-relaxed">
            <p className="font-medium text-slate-700">Strict One-Time Guarantee</p>
            <p>
              Once installation completes, Aeterna Vault writes{' '}
              <code className="text-slate-700">.aeterna-setup.lock</code>, disables all setup
              routes (HTTP 404), and permanently redirects <code className="text-slate-700">/setup</code> to{' '}
              <code className="text-slate-700">/</code>.
            </p>
          </div>
        </aside>

        {/* Right Primary Configuration Pane */}
        <main className="flex-1 px-6 lg:px-14 py-8 lg:py-12 max-w-3xl">
          {tokenBlocked && !completionInfo && (
            <div
              role="alert"
              className="mb-6 px-4 py-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>
                {status.tokenLockedOut
                  ? 'Web setup has been locked after 5 invalid token attempts. Restart the server on the host to generate a fresh bootstrap token.'
                  : 'The 30-minute one-time setup token has expired. Restart the server on the host to issue a fresh token.'}
              </span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-6 px-4 py-3.5 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {completionInfo ? (
            <section className="space-y-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
                    Installation Complete & Permanently Sealed
                  </h1>
                  <p className="text-sm text-slate-500 mt-0.5">
                    Your database is connected, schema is initialized, and this setup wizard will
                    never appear again.
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 text-sm">
                <div className="px-5 py-3.5 flex items-center justify-between">
                  <span className="text-slate-500">Database engine</span>
                  <span className="font-medium text-slate-900">{completionInfo.dialect}</span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between">
                  <span className="text-slate-500">Server version</span>
                  <span className="font-mono text-xs text-slate-800">
                    {completionInfo.engineVersion}
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between">
                  <span className="text-slate-500">Transport encryption</span>
                  <span className="font-mono text-xs text-slate-800">
                    {completionInfo.tlsCipher}
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between">
                  <span className="text-slate-500">11-table schema & 26 composite indexes</span>
                  <span className="font-medium text-emerald-700">
                    {completionInfo.schemaApplied ? 'Initialized & verified' : 'Skipped by operator'}
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between">
                  <span className="text-slate-500">Permanent lock file</span>
                  <span className="font-mono text-xs text-emerald-700">.aeterna-setup.lock (0600)</span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={onSetupCompleted}
                  className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
                >
                  Launch Aeterna Vault
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          ) : step === 1 ? (
            <form onSubmit={handleVerifyTokenAndContinue} className="space-y-8">
              <div>
                <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  01. Preflight Check & One-Time Access
                </h1>
                <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                  Verify your server runtime and enter the 256-bit one-time setup token printed in
                  your server terminal (expires after 30 minutes or 5 failed attempts).
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Server className="w-4 h-4 text-slate-500" />
                    <div>
                      <p className="text-sm font-medium text-slate-900">Node.js Runtime</p>
                      <p className="text-xs text-slate-500">Requires Node.js 20.19+ or 22 LTS</p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      status.nodeOk ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {status.nodeVersion} · {status.nodeOk ? 'Ready' : 'Upgrade required'}
                  </span>
                </div>

                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="w-4 h-4 text-slate-500" />
                    <div>
                      <p className="text-sm font-medium text-slate-900">Firebase Authentication</p>
                      <p className="text-xs text-slate-500">
                        Reads project settings from firebase-applet-config.json
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      status.firebaseConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {status.firebaseConfigured ? 'Configured' : 'Add config file for Google Sign-In'}
                  </span>
                </div>

                <div className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Lock className="w-4 h-4 text-slate-500" />
                    <div>
                      <p className="text-sm font-medium text-slate-900">One-Time Seal Policy</p>
                      <p className="text-xs text-slate-500">
                        Setup disappears permanently after initial completion
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-slate-700">Awaiting first-time setup</span>
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="setup-bootstrap-token"
                  className="block text-sm font-medium text-slate-900"
                >
                  One-Time Server Bootstrap Token
                </label>
                <p className="text-xs text-slate-500">
                  Printed once in your server console on unconfigured startup.
                </p>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="setup-bootstrap-token"
                    type={showToken ? 'text' : 'password'}
                    value={setupToken}
                    disabled={tokenBlocked}
                    onChange={(e) => setSetupToken(e.target.value)}
                    placeholder="Paste 64-character hex token from server console"
                    autoComplete="off"
                    className="w-full pl-10 pr-11 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 disabled:bg-slate-50 focus:border-blue-600 focus:ring-0"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-label={showToken ? 'Hide token' : 'Show token'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between">
                <span className="text-xs text-slate-500">
                  {tokenVerified ? 'Token verified for this session' : 'Required once on fresh install'}
                </span>
                <button
                  type="submit"
                  disabled={Boolean(busyLabel) || tokenBlocked}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {busyLabel ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    <>
                      Continue to Database
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : step === 2 ? (
            <form onSubmit={handleContinueFromDatabase} className="space-y-7">
              <div>
                <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  02. Database Engine & Connection
                </h1>
                <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                  Connect your Oracle HeatWave MySQL, MySQL 8.0+, Google Cloud SQL, or PostgreSQL
                  database. Credentials are written exclusively to local{' '}
                  <code className="text-slate-700">.env</code> with <code className="text-slate-700">0600</code> permissions.
                </p>
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-900 mb-2">
                  Select Database Engine
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectDialect('mysql')}
                    className={`p-4 rounded-lg border text-left transition-colors ${
                      dialect === 'mysql'
                        ? 'border-slate-900 bg-slate-50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900">
                        MySQL 8.0+ / Oracle HeatWave
                      </span>
                      <Database className="w-4 h-4 text-slate-500" />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      TLS pool, InnoDB ROW_FORMAT=DYNAMIC, binary LONGBLOB & 26 indexes
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectDialect('postgresql')}
                    className={`p-4 rounded-lg border text-left transition-colors ${
                      dialect === 'postgresql'
                        ? 'border-slate-900 bg-slate-50 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900">
                        PostgreSQL 15+ / Cloud SQL
                      </span>
                      <Database className="w-4 h-4 text-slate-500" />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Drizzle ORM, native BYTEA binary blobs & Cloud SQL Unix socket support
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="db-host" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Host / Endpoint {dialect === 'postgresql' ? 'or Unix Socket' : ''}
                  </label>
                  <input
                    id="db-host"
                    type="text"
                    value={host}
                    onChange={(e) => {
                      setHost(e.target.value);
                      setConnectionResult(null);
                    }}
                    placeholder={dialect === 'mysql' ? '10.0.1.25' : 'localhost'}
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="db-port" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Port
                  </label>
                  <input
                    id="db-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                      setConnectionResult(null);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="db-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Database Name
                  </label>
                  <input
                    id="db-name"
                    type="text"
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder="aeterna_vault"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="db-user" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Username
                  </label>
                  <input
                    id="db-user"
                    type="text"
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                    placeholder="aeterna_app"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="db-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Database Password
                </label>
                <div className="relative">
                  <input
                    id="db-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter database password"
                    autoComplete="new-password"
                    className="w-full pl-3.5 pr-11 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {dialect === 'mysql' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="db-ssl-mode" className="block text-xs font-medium text-slate-700 mb-1.5">
                      TLS / SSL Mode
                    </label>
                    <select
                      id="db-ssl-mode"
                      value={sslMode}
                      onChange={(e) => setSslMode(e.target.value as typeof sslMode)}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                    >
                      <option value="REQUIRED">REQUIRED (Recommended)</option>
                      <option value="VERIFY_CA">VERIFY_CA (Strict CA check)</option>
                      <option value="VERIFY_IDENTITY">VERIFY_IDENTITY (CA + Host)</option>
                      <option value="PREFERRED">PREFERRED</option>
                      <option value="DISABLED">DISABLED (Local only)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="db-ssl-ca" className="block text-xs font-medium text-slate-700 mb-1.5">
                      CA Certificate PEM Path (Optional)
                    </label>
                    <input
                      id="db-ssl-ca"
                      type="text"
                      value={sslCaPath}
                      onChange={(e) => setSslCaPath(e.target.value)}
                      placeholder="/etc/ssl/certs/oci-ca.pem"
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="db-admin-user" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Migration Admin User (Optional)
                    </label>
                    <input
                      id="db-admin-user"
                      type="text"
                      value={adminUser}
                      onChange={(e) => setAdminUser(e.target.value)}
                      placeholder="Defaults to app username"
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="db-admin-pass" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Migration Admin Password (Optional)
                    </label>
                    <input
                      id="db-admin-pass"
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Defaults to app password"
                      autoComplete="new-password"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                </div>
              )}

              {connectionResult && (
                <div className="px-4 py-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-medium">Connection verified</span>
                  </div>
                  <span className="font-mono tabular-nums">
                    {connectionResult.engineVersion} · TLS: {connectionResult.tlsCipher} · Tables:{' '}
                    {connectionResult.existingTableCount}
                  </span>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setErrorMessage(null);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={Boolean(busyLabel)}
                    onClick={handleTestConnection}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    {busyLabel ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Test Connection
                  </button>
                  <button
                    type="submit"
                    disabled={Boolean(busyLabel)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    Continue to Defaults
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </form>
          ) : step === 3 ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setErrorMessage(null);
                setStep(4);
              }}
              className="space-y-7"
            >
              <div>
                <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  03. Production Scale & Schema Defaults
                </h1>
                <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                  Pre-tuned for 100,000+ user concurrency with bounded SQL pools, sliding-window
                  rate limits, and automatic 11-table schema creation.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pool-limit" className="block text-xs font-medium text-slate-700 mb-1.5">
                    SQL Connection Pool Max (5–200)
                  </label>
                  <input
                    id="pool-limit"
                    type="number"
                    min={5}
                    max={200}
                    value={poolLimit}
                    onChange={(e) => setPoolLimit(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Default 25 (leaves headroom for horizontal app nodes on HeatWave).
                  </p>
                </div>

                <div>
                  <label htmlFor="rate-limit" className="block text-xs font-medium text-slate-700 mb-1.5">
                    API Rate Limit (req / min / IP)
                  </label>
                  <input
                    id="rate-limit"
                    type="number"
                    min={20}
                    max={5000}
                    value={apiRateLimitPerMin}
                    onChange={(e) => setApiRateLimitPerMin(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Default 180 req/min protects vault sync & auth routes from bursts.
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="app-url" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Public Application Origin (APP_URL)
                </label>
                <input
                  id="app-url"
                  type="url"
                  value={appUrl}
                  onChange={(e) => setAppUrl(e.target.value)}
                  placeholder="https://vault.example.com"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>

              <label className="flex items-start gap-3 p-4 rounded-lg border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applySchema}
                  onChange={(e) => setApplySchema(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                />
                <span className="text-sm">
                  <span className="font-medium text-slate-900 block">
                    Initialize 11-table schema & 26 composite indexes automatically
                  </span>
                  <span className="text-xs text-slate-500 block mt-0.5">
                    Creates the database if missing, applies ROW_FORMAT=DYNAMIC, binary LONGBLOB /
                    BYTEA storage, sync_version, and all 100K+ scale indexes.
                  </span>
                </span>
              </label>

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Review Configuration
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-7">
              <div>
                <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
                  04. Review, Apply & Permanently Seal
                </h1>
                <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                  Confirm your deployment settings below. Submitting writes{' '}
                  <code className="text-slate-700">.env</code> (mode 0600), initializes the schema,
                  and permanently disables this installer forever.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 text-sm">
                <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500">Database engine</span>
                  <span className="font-medium text-slate-900">
                    {dialect === 'mysql' ? 'MySQL 8.0+ / Oracle HeatWave' : 'PostgreSQL / Cloud SQL'}
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500">Endpoint</span>
                  <span className="font-mono text-xs text-slate-800 tabular-nums">
                    {host}:{port} / {database}
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500">Database user</span>
                  <span className="font-mono text-xs text-slate-800">
                    {user} · Password {password ? '••••••••' : '(not entered)'}
                  </span>
                </div>
                {dialect === 'mysql' && (
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <span className="text-slate-500">TLS / SSL mode</span>
                    <span className="font-mono text-xs text-slate-800">{sslMode}</span>
                  </div>
                )}
                <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500">Scale tuning</span>
                  <span className="font-mono text-xs text-slate-800 tabular-nums">
                    Pool {poolLimit} · Rate limit {apiRateLimitPerMin}/min
                  </span>
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <span className="text-slate-500">Schema & 26 indexes</span>
                  <span className="font-medium text-slate-900">
                    {applySchema ? 'Apply automatically' : 'Skip (already provisioned)'}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 flex items-start gap-3 text-xs text-slate-600 leading-relaxed">
                <SlidersHorizontal className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <span>
                  After this step completes, the one-time setup token is purged from RAM,{' '}
                  <code className="text-slate-800">/api/setup/*</code> returns HTTP 404, and{' '}
                  <code className="text-slate-800">/setup</code> permanently redirects to{' '}
                  <code className="text-slate-800">/</code>.
                </span>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={Boolean(busyLabel)}
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyLabel) || tokenBlocked}
                  onClick={handleCompleteSetup}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {busyLabel ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Applying & Sealing...
                    </>
                  ) : (
                    <>
                      Complete Setup & Seal Permanently
                      <Lock className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
