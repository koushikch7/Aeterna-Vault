import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { computeNomineePoolHealth } from '../../engine/escalationEngine';
import type {
  NomineeKeyShare,
  NomineeRecord,
  NomineeRecoveryKeyfile,
  NomineeStatus,
  ReleasePolicyRecord,
} from '../../types/vault';
import { NOMINEE_BACKUP_PBKDF2_ITERATIONS } from '../../crypto/vaultCrypto';
import { formatShortDate, getNomineeStatusMeta } from '../../utils/formatters';
import {
  EASE_OUT_EXPO,
  MonogramAvatar,
  QuorumTopologyGraph,
} from '../visuals/VaultInfographics';

interface NomineeRegistryProps {
  nominees: NomineeRecord[];
  policies: ReleasePolicyRecord[];
  nomineeKeyShares: NomineeKeyShare[];
  onAddNominee: (params: {
    name: string;
    email: string;
    phone: string;
    relationship: string;
    roleTag: string;
  }) => Promise<void>;
  onAcceptInviteGenerateKey: (nomineeId: string, nomineePassphrase: string) => Promise<void>;
  onUpdateNomineeStatus: (nomineeId: string, status: NomineeStatus) => Promise<void>;
  onDeleteNominee: (nomineeId: string) => Promise<void>;
}

const INPUT_CLASS =
  'w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors';

export function NomineeRegistry({
  nominees,
  policies,
  nomineeKeyShares,
  onAddNominee,
  onAcceptInviteGenerateKey,
  onUpdateNomineeStatus,
  onDeleteNominee,
}: NomineeRegistryProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('');
  const [roleTag, setRoleTag] = useState('Co-Trustee');
  const [formError, setFormError] = useState<string | null>(null);

  // Key setup modal state
  const [keySetupNominee, setKeySetupNominee] = useState<NomineeRecord | null>(null);
  const [keyPassphrase, setKeyPassphrase] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  const unhealthyPolicies = policies
    .map((p) => ({ policy: p, health: computeNomineePoolHealth(p, nominees) }))
    .filter((x) => !x.health.isHealthy);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !email.trim()) {
      setFormError('Nominee name and email address are required.');
      return;
    }
    await onAddNominee({
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim() || '+1 (555) 010-2000',
      relationship: relationship.trim() || 'Trusted Contact',
      roleTag: roleTag.trim() || 'Nominee',
    });
    setName('');
    setEmail('');
    setPhone('');
    setRelationship('');
    setRoleTag('Co-Trustee');
    setShowAddForm(false);
  };

  const handleGenerateKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keySetupNominee) return;
    setKeyError(null);
    if (keyPassphrase.length < 6) {
      setKeyError('Enter a recovery passphrase of at least 6 characters for this nominee.');
      return;
    }
    setKeyBusy(true);
    try {
      await onAcceptInviteGenerateKey(keySetupNominee.id, keyPassphrase);
      setKeySetupNominee(null);
      setKeyPassphrase('');
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Key generation failed.');
    } finally {
      setKeyBusy(false);
    }
  };

  const downloadRecoveryKeyfile = (nominee: NomineeRecord) => {
    if (
      !nominee.publicKeyB64 ||
      !nominee.encryptedPrivateKeyBackup ||
      !nominee.privateKeyBackupIvB64 ||
      !nominee.privateKeyBackupSaltB64
    ) {
      return;
    }
    const keyfile: NomineeRecoveryKeyfile = {
      format: 'AETERNA_NOMINEE_KEYFILE_V1',
      nomineeId: nominee.id,
      nomineeName: nominee.name,
      nomineeEmail: nominee.email,
      publicKeyB64: nominee.publicKeyB64,
      publicKeyFingerprint: nominee.publicKeyFingerprint ?? '',
      encryptedPrivateKeyBackup: nominee.encryptedPrivateKeyBackup,
      privateKeyBackupIvB64: nominee.privateKeyBackupIvB64,
      privateKeyBackupSaltB64: nominee.privateKeyBackupSaltB64,
      pbkdf2Iterations: nominee.demoPassphraseHint ? 60_000 : NOMINEE_BACKUP_PBKDF2_ITERATIONS,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(keyfile, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aeterna-nominee-key-${nominee.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Nominee Registry &amp; Key Custody
          </h1>
          <p className="text-sm text-slate-600">
            Each verified custodian holds a 2048-bit RSA-OAEP keypair used to wrap their individual Shamir key shares.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Add Nominee
        </button>
      </div>

      {/* Live Key-Custody Matrix */}
      {nominees.length > 0 && (() => {
        const primaryPolicy = policies[0];
        const primaryHealth = primaryPolicy
          ? computeNomineePoolHealth(primaryPolicy, nominees)
          : null;
        const verifiedCount = nominees.filter(
          (n) => n.status === 'VERIFIED' && Boolean(n.publicKeyB64)
        ).length;
        const reqK = primaryHealth
          ? primaryHealth.requiredK
          : Math.max(1, Math.ceil(verifiedCount * 0.75));
        const topologyNominees = primaryPolicy
          ? nominees.filter((n) => primaryPolicy.assignedNomineeIds.includes(n.id))
          : nominees;

        return (
          <QuorumTopologyGraph
            nominees={topologyNominees.length > 0 ? topologyNominees : nominees}
            requiredK={reqK}
            totalVerified={primaryHealth ? primaryHealth.verifiedCount : verifiedCount}
            policyLabel={
              primaryPolicy
                ? `${primaryPolicy.name} — Key Custody Roster`
                : 'Vault Key Custody Roster'
            }
            sharesCount={nomineeKeyShares.length}
          />
        );
      })()}

      {/* Quorum Pool Health Alert */}
      <AnimatePresence>
        {unhealthyPolicies.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            role="alert"
            className="border border-amber-200 bg-amber-50 rounded-lg p-4 space-y-2"
          >
            <div className="flex items-center gap-2 text-amber-900 text-sm font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Quorum Pool Health Warning</span>
            </div>
            <ul className="space-y-1 text-xs text-amber-900/90">
              {unhealthyPolicies.map(({ policy, health }) => (
                <li key={policy.id}>
                  <strong>{policy.name}:</strong> {health.warningMessage}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Nominee Form */}
      <AnimatePresence>
        {showAddForm && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            onSubmit={handleAddSubmit}
            className="border border-slate-200 bg-slate-50/70 rounded-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-950">Register New Nominee</h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                aria-label="Cancel adding nominee"
                className="text-slate-400 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="nom-name" className="block text-xs font-medium text-slate-700">
                  Full Name
                </label>
                <input
                  id="nom-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sophia Patel"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="nom-email" className="block text-xs font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  id="nom-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sophia@example.com"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="nom-phone" className="block text-xs font-medium text-slate-700">
                  Phone (SMS / WhatsApp Alert 4)
                </label>
                <input
                  id="nom-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 (415) 555-0190"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="nom-rel" className="block text-xs font-medium text-slate-700">
                  Relationship
                </label>
                <input
                  id="nom-rel"
                  type="text"
                  value={relationship}
                  onChange={(e) => setRelationship(e.target.value)}
                  placeholder="Spouse, Brother, Attorney..."
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="nom-role" className="block text-xs font-medium text-slate-700">
                  Role Tag
                </label>
                <input
                  id="nom-role"
                  type="text"
                  value={roleTag}
                  onChange={(e) => setRoleTag(e.target.value)}
                  placeholder="Primary Executor, Witness..."
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            {formError && <p className="text-xs text-red-700">{formError}</p>}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
              >
                Save Nominee &amp; Send Invite
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Nominee List */}
      {nominees.length === 0 ? (
        <div className="border border-slate-200 bg-slate-50/50 rounded-lg p-12 text-center space-y-3">
          <UserCheck className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">No nominees registered yet</h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            Add trusted individuals (spouse, siblings, legal counsel) and generate their RSA-OAEP keypairs so release policies can split encrypted DEKs across them.
          </p>
        </div>
      ) : (
        <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {nominees.map((nominee, idx) => {
            const statusMeta = getNomineeStatusMeta(nominee.status);
            const shareCount = nomineeKeyShares.filter((s) => s.nomineeId === nominee.id).length;

            return (
              <motion.div
                key={nominee.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.18,
                  delay: Math.min(idx * 0.025, 0.12),
                  ease: EASE_OUT_EXPO,
                }}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <MonogramAvatar name={nominee.name} status={nominee.status} size="md" />
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h2 className="text-base font-semibold text-slate-950">{nominee.name}</h2>
                      <span className="text-xs text-slate-500">
                        {nominee.relationship} · {nominee.roleTag}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span className="font-mono">{nominee.email}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{nominee.phone}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusMeta.textColorClass}`}>
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 font-mono tabular-nums">
                      {nominee.publicKeyFingerprint ? (
                        <>
                          <span>RSA-OAEP Fingerprint: {nominee.publicKeyFingerprint}</span>
                          <span aria-hidden="true">·</span>
                          <span>{shareCount} encrypted share(s) held</span>
                        </>
                      ) : (
                        <span>Awaiting browser RSA-OAEP keypair generation</span>
                      )}
                      {nominee.lastVerifiedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Annual Heartbeat: {formatShortDate(nominee.lastVerifiedAt)}</span>
                        </>
                      )}
                      {nominee.demoPassphraseHint && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600">
                            Recovery passphrase: {nominee.demoPassphraseHint}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0 pl-12 lg:pl-0">
                  {nominee.status === 'PENDING_KEY' || !nominee.publicKeyB64 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setKeySetupNominee(nominee);
                        setKeyPassphrase('');
                        setKeyError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Accept Invite (Setup Keypair)
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => downloadRecoveryKeyfile(nominee)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export Keyfile (.json)
                      </button>

                      {nominee.status === 'VERIFIED' ? (
                        <button
                          type="button"
                          onClick={() => onUpdateNomineeStatus(nominee.id, 'UNREACHABLE')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:text-amber-700 hover:border-amber-300 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Mark Unreachable
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onUpdateNomineeStatus(nominee.id, 'VERIFIED')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Confirm Heartbeat
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => onDeleteNominee(nominee.id)}
                    aria-label={`Remove nominee ${nominee.name}`}
                    className="p-2 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Nominee Key Generation Modal */}
      <AnimatePresence>
        {keySetupNominee && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="nominee-key-modal-title"
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="bg-white border border-slate-200 shadow-xl rounded-lg max-w-md w-full p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="nominee-key-modal-title" className="text-base font-semibold text-slate-950">
                    Generate RSA-OAEP Keypair for {keySetupNominee.name}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Generates this custodian&apos;s 2048-bit keypair in-browser. Their public key wraps Shamir shares; their private key is encrypted with this passphrase.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKeySetupNominee(null)}
                  aria-label="Close key setup dialog"
                  className="text-slate-400 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleGenerateKeySubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="nom-key-pass" className="block text-xs font-medium text-slate-700">
                    Nominee Private Key Passphrase
                  </label>
                  <input
                    id="nom-key-pass"
                    type="text"
                    value={keyPassphrase}
                    onChange={(e) => setKeyPassphrase(e.target.value)}
                    placeholder="e.g. sophia-recovery-key"
                    className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                  />
                  <p className="text-[11px] text-slate-500">
                    Required later when this custodian unlocks their Shamir share in the Claim Portal.
                  </p>
                </div>

                {keyError && <p className="text-xs text-red-700">{keyError}</p>}

                <div className="flex items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setKeySetupNominee(null)}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={keyBusy}
                    className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {keyBusy ? 'Generating 2048-bit RSA-OAEP...' : 'Generate Keypair & Verify'}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
