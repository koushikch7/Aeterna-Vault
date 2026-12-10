import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  createMasterVaultCredentials,
  decryptText,
  generateNomineeKeyPair,
  unlockMasterVault,
  unwrapDEK,
} from './crypto/vaultCrypto';
import {
  applyOwnerVetoOrCheckIn,
  evaluateClaimQuorum,
  evaluatePolicyEscalation,
  MS_PER_DAY,
} from './engine/escalationEngine';
import {
  appendAuditEntry,
  createEmptyState,
  createEncryptedVaultItem,
  distributePolicyKeyShares,
  seedDemoPersona,
  vaultRepository,
} from './store/repository';
import type {
  ActivePersona,
  AppSection,
  ClaimSubmission,
  DecryptedVaultItem,
  NomineeKeyShare,
  NomineeRecord,
  NomineeStatus,
  NomineeVote,
  PolicyItemRule,
  ProofCategory,
  ProofExtractedMeta,
  ReleasePolicyRecord,
  VaultDatabaseState,
  VaultItemPayload,
  VaultItemType,
} from './types/vault';
import { VaultUnlockScreen } from './components/auth/VaultUnlockScreen';
import { AppShell } from './components/layout/AppShell';
import { VaultDashboard } from './components/vault/VaultDashboard';
import { VaultItemModal } from './components/vault/VaultItemModal';
import { ItemInspectorModal } from './components/vault/ItemInspectorModal';
import { NomineeRegistry } from './components/nominees/NomineeRegistry';
import { PolicyBuilder } from './components/policies/PolicyBuilder';
import { ClaimPortal } from './components/claim/ClaimPortal';
import { AuditAndOutboxView } from './components/audit/AuditAndOutboxView';
import { AboutGuideView } from './components/about/AboutGuideView';
import { TimeMachineDrawer } from './components/dev/TimeMachineDrawer';
import { AeternaLogo, EASE_OUT_EXPO } from './components/visuals/VaultInfographics';
import {
  FirstTimeSetupWizard,
  type SetupStatusData,
} from './components/setup/FirstTimeSetupWizard';

function VaultApp() {
  const { authUser, authLoading, authError, signInWithGoogle, signOutUser, getIdToken } = useAuth();

  const [dbState, setDbState] = useState<VaultDatabaseState>(createEmptyState());
  const [loadingInit, setLoadingInit] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  // Master Vault Key lives exclusively in browser RAM while unlocked
  const [masterVaultKeyBytes, setMasterVaultKeyBytes] = useState<Uint8Array | null>(null);
  const [decryptedItems, setDecryptedItems] = useState<DecryptedVaultItem[]>([]);

  const [activeSection, setActiveSection] = useState<AppSection>('vault');
  const [activePersona, setActivePersona] = useState<ActivePersona>({ kind: 'OWNER' });
  const [showPreAuthAbout, setShowPreAuthAbout] = useState(false);

  // Modals & notifications
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<DecryptedVaultItem | null>(null);
  const [inspectingItemId, setInspectingItemId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const nowMs = useMemo(
    () => Date.now() + dbState.simulatedClockOffsetDays * MS_PER_DAY,
    [dbState.simulatedClockOffsetDays]
  );

  const showToast = useCallback((msg: string) => {
    setStatusBanner(msg);
  }, []);

  useEffect(() => {
    if (!statusBanner) return;
    const t = setTimeout(() => setStatusBanner(null), 4500);
    return () => clearTimeout(t);
  }, [statusBanner]);

  const commitState = useCallback(async (nextState: VaultDatabaseState) => {
    setDbState(nextState);
    setErrorBanner(null);
    try {
      await vaultRepository.saveState(nextState);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to save vault changes. Please retry.';
      setErrorBanner(msg);
    }
  }, []);

  // Load vault state whenever Firebase authentication state resolves or switches user
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    async function boot() {
      setLoadingInit(true);
      setSyncError(null);
      try {
        const params = new URLSearchParams(window.location.search);
        if (!authUser && params.get('autostart') === '1') {
          vaultRepository.useLocalStorage();
          const seeded = await seedDemoPersona(vaultRepository);
          if (!cancelled) {
            setDbState(seeded.state);
            setMasterVaultKeyBytes(seeded.masterVaultKeyBytes);
          }
          return;
        }

        if (authUser) {
          vaultRepository.useCloudTokenProvider(getIdToken);
          const loaded = await vaultRepository.loadState();
          if (!cancelled) {
            setDbState(loaded);
            setMasterVaultKeyBytes(null);
            setDecryptedItems([]);
          }
        } else {
          vaultRepository.useLocalStorage();
          const loaded = await vaultRepository.loadState();
          if (!cancelled) {
            setDbState(loaded);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(
            err instanceof Error ? err.message : 'Unable to load your vault right now.'
          );
          setDbState(createEmptyState());
        }
      } finally {
        if (!cancelled) setLoadingInit(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, [authUser, authLoading, getIdToken]);

  // Decrypt vault records in-memory whenever unlocked with Master Vault Key
  useEffect(() => {
    if (!masterVaultKeyBytes) {
      setDecryptedItems([]);
      return;
    }
    let cancelled = false;
    async function decryptAll() {
      const out: DecryptedVaultItem[] = [];
      for (const record of dbState.vaultItems) {
        if (record.destroyedAfterRead) {
          out.push({
            record,
            title: '[Destroyed Confession Record]',
            payload: {
              summary: 'Ciphertext permanently purged after one-time public read.',
              tags: ['Burned'],
            },
          });
          continue;
        }
        try {
          const dek = await unwrapDEK(
            record.wrappedDekB64,
            record.wrappedDekIvB64,
            masterVaultKeyBytes!
          );
          const [title, payloadJson] = await Promise.all([
            decryptText(record.encryptedTitleB64, record.titleIvB64, dek),
            decryptText(record.encryptedPayloadB64, record.payloadIvB64, dek),
          ]);
          out.push({
            record,
            title,
            payload: JSON.parse(payloadJson) as VaultItemPayload,
          });
        } catch {
          out.push({
            record,
            title: '[Unable to decrypt item]',
            payload: { summary: 'Ciphertext verification failed.', tags: [] },
          });
        }
      }
      if (!cancelled) setDecryptedItems(out);
    }
    decryptAll();
    return () => {
      cancelled = true;
    };
  }, [dbState.vaultItems, masterVaultKeyBytes]);

  // Helper: Re-evaluate all policies against a target timestamp
  const evaluateAllPoliciesAt = useCallback(
    async (baseState: VaultDatabaseState, targetNowMs: number): Promise<VaultDatabaseState> => {
      if (!baseState.user) return baseState;
      const updatedPolicies: ReleasePolicyRecord[] = [];
      const updatedClaims = [...baseState.claims];
      let nextNotifications = [...baseState.notifications];
      let nextAuditLogs = [...baseState.auditLogs];

      for (const policy of baseState.policies) {
        const claimIdx = updatedClaims.findIndex(
          (c) =>
            c.policyId === policy.id &&
            (c.status === 'PENDING_QUORUM' || c.status === 'VETO_COOLING')
        );
        const activeClaim = claimIdx >= 0 ? updatedClaims[claimIdx] : undefined;

        const step = evaluatePolicyEscalation(
          policy,
          baseState.user.fullName,
          baseState.user.email,
          baseState.user.phone,
          baseState.user.lastCheckInAt,
          baseState.nominees,
          activeClaim,
          baseState.policyRules,
          targetNowMs
        );

        updatedPolicies.push(step.updatedPolicy);
        if (claimIdx >= 0 && step.updatedClaim) {
          updatedClaims[claimIdx] = step.updatedClaim;
        }
        if (step.notifications.length > 0) {
          nextNotifications = [...step.notifications, ...nextNotifications];
        }
        for (const ev of step.auditEvents) {
          nextAuditLogs = await appendAuditEntry(
            nextAuditLogs,
            baseState.user.id,
            ev.actor,
            ev.actorRole,
            ev.action,
            ev.details,
            ev.timestamp
          );
        }
      }

      return {
        ...baseState,
        policies: updatedPolicies,
        claims: updatedClaims,
        notifications: nextNotifications,
        auditLogs: nextAuditLogs,
      };
    },
    []
  );

  // Re-split Shamir shares across all active policies when items/nominees/policies update
  const rebuildSharesForPolicies = useCallback(
    async (
      state: VaultDatabaseState,
      mvk: Uint8Array,
      targetPolicyIds?: string[]
    ): Promise<NomineeKeyShare[]> => {
      const keptShares = targetPolicyIds
        ? state.nomineeKeyShares.filter((s) => !targetPolicyIds.includes(s.policyId))
        : [];
      const policiesToRebuild = targetPolicyIds
        ? state.policies.filter((p) => targetPolicyIds.includes(p.id) && p.state !== 'RELEASED')
        : state.policies.filter((p) => p.state !== 'RELEASED');

      const newlyGenerated: NomineeKeyShare[] = [];
      for (const pol of policiesToRebuild) {
        const polShares = await distributePolicyKeyShares({
          policy: pol,
          policyRules: state.policyRules,
          vaultItems: state.vaultItems,
          nominees: state.nominees,
          masterVaultKeyBytes: mvk,
          nowMs,
        });
        newlyGenerated.push(...polShares);
      }
      return [...keptShares, ...newlyGenerated];
    },
    [nowMs]
  );

  // Auth handlers
  const handleUnlockExisting = async (passphrase: string) => {
    if (!dbState.user) throw new Error('No existing vault found.');
    const mvk = await unlockMasterVault(
      passphrase,
      dbState.user.masterSaltB64,
      dbState.user.passwordAuthHash,
      dbState.user.encryptedMasterVaultKey,
      dbState.user.masterKeyIvB64,
      dbState.user.pbkdf2Iterations
    );

    const checkInRes = applyOwnerVetoOrCheckIn(
      dbState.policies,
      dbState.claims,
      dbState.nominees,
      dbState.user.fullName,
      nowMs,
      false,
      'AUTO_LOGIN'
    );

    let nextAudit = dbState.auditLogs;
    for (const ev of checkInRes.auditEvents) {
      nextAudit = await appendAuditEntry(
        nextAudit,
        dbState.user.id,
        ev.actor,
        ev.actorRole,
        ev.action,
        ev.details,
        ev.timestamp
      );
    }

    await commitState({
      ...dbState,
      user: {
        ...dbState.user,
        lastCheckInAt: nowMs,
        status: 'ACTIVE',
      },
      policies: checkInRes.updatedPolicies,
      claims: checkInRes.updatedClaims,
      notifications: [...checkInRes.notifications, ...dbState.notifications],
      auditLogs: nextAudit,
    });

    setMasterVaultKeyBytes(mvk);
    setActivePersona({ kind: 'OWNER' });
    setActiveSection('vault');
    showToast(
      checkInRes.resetPoliciesCount > 0 || checkInRes.revokedClaimsCount > 0
        ? `Vault unlocked & automatic check-in recorded — reset ${checkInRes.resetPoliciesCount} escalating policy(ies) to ACTIVE and revoked ${checkInRes.revokedClaimsCount} claim(s).`
        : 'Vault unlocked — automatic owner check-in recorded and inactivity timers refreshed.'
    );
  };

  const handleCreateVault = async (params: {
    fullName: string;
    email: string;
    phone: string;
    passphrase: string;
  }) => {
    await vaultRepository.clearAll();
    const createdAt = Date.now();
    const creds = await createMasterVaultCredentials(params.passphrase);
    const userId = `usr_${createdAt}`;

    const auditLogs = await appendAuditEntry(
      [],
      userId,
      params.fullName,
      'OWNER',
      'VAULT_INITIALIZED',
      'Created zero-knowledge Master Vault with PBKDF2-SHA256 (600,000 iterations).',
      createdAt
    );

    const freshState: VaultDatabaseState = {
      ...createEmptyState(),
      user: {
        id: userId,
        fullName: params.fullName,
        email: params.email,
        phone: params.phone,
        passwordAuthHash: creds.passwordAuthHash,
        masterSaltB64: creds.masterSaltB64,
        pbkdf2Iterations: creds.pbkdf2Iterations,
        encryptedMasterVaultKey: creds.encryptedMasterVaultKey,
        masterKeyIvB64: creds.masterKeyIvB64,
        publicKeyB64: creds.ownerPublicKeyB64,
        lastCheckInAt: createdAt,
        status: 'ACTIVE',
        createdAt,
      },
      auditLogs,
    };

    await commitState(freshState);
    setMasterVaultKeyBytes(creds.masterVaultKeyBytes);
    setActivePersona({ kind: 'OWNER' });
    setActiveSection('vault');
    showToast('Zero-Knowledge Master Vault initialized.');
  };

  const handleLoadDemoPersona = async () => {
    const seeded = await seedDemoPersona(vaultRepository);
    setDbState(seeded.state);
    setMasterVaultKeyBytes(seeded.masterVaultKeyBytes);
    setActivePersona({ kind: 'OWNER' });
    setActiveSection('vault');
    showToast('Loaded Elena Vance Demo Persona with real RSA-OAEP & Shamir shares.');
  };

  const handleResetVault = async () => {
    await vaultRepository.clearAll();
    setDbState(createEmptyState());
    setMasterVaultKeyBytes(null);
    setDecryptedItems([]);
    showToast('Vault data cleared.');
  };

  const handleLockVault = () => {
    setMasterVaultKeyBytes(null);
    setDecryptedItems([]);
    setActivePersona({ kind: 'OWNER' });
  };

  const handleSignOut = async () => {
    setMasterVaultKeyBytes(null);
    setDecryptedItems([]);
    setActivePersona({ kind: 'OWNER' });
    setActiveSection('vault');
    vaultRepository.useLocalStorage();
    await signOutUser();
  };

  // Vault Item handlers
  const handleSaveVaultItem = async (params: {
    id?: string;
    type: VaultItemType;
    title: string;
    payload: VaultItemPayload;
    file?: { fileName: string; mimeType: string; bytes: Uint8Array };
  }) => {
    if (!dbState.user || !masterVaultKeyBytes) return;

    const existingRecord = params.id
      ? dbState.vaultItems.find((i) => i.id === params.id)
      : undefined;

    // If editing a DOCUMENT without uploading a replacement file, preserve its file bytes by re-encrypting under the new DEK
    let fileToEncrypt = params.file;
    if (!fileToEncrypt && existingRecord?.fileMeta) {
      const oldBlob = await vaultRepository.loadEncryptedBlob(existingRecord.fileMeta.blobId);
      if (oldBlob) {
        const oldDek = await unwrapDEK(
          existingRecord.wrappedDekB64,
          existingRecord.wrappedDekIvB64,
          masterVaultKeyBytes
        );
        const { decryptBytesWithKey } = await import('./crypto/vaultCrypto');
        const plainBytes = await decryptBytesWithKey(
          oldBlob,
          existingRecord.fileMeta.fileIvB64,
          oldDek
        );
        fileToEncrypt = {
          fileName: existingRecord.fileMeta.fileName,
          mimeType: existingRecord.fileMeta.mimeType,
          bytes: plainBytes,
        };
      }
    }

    const encryptedRecord = await createEncryptedVaultItem({
      id: params.id,
      userId: dbState.user.id,
      type: params.type,
      title: params.title,
      payload: params.payload,
      file: fileToEncrypt,
      masterVaultKeyBytes,
      nowMs,
      storage: vaultRepository,
    });

    const nextItems = existingRecord
      ? dbState.vaultItems.map((i) => (i.id === encryptedRecord.id ? encryptedRecord : i))
      : [encryptedRecord, ...dbState.vaultItems];

    const linkedPolicyIds = Array.from(
      new Set(
        dbState.policyRules
          .filter((r) => r.vaultItemId === encryptedRecord.id)
          .map((r) => r.policyId)
      )
    );

    const draftState: VaultDatabaseState = {
      ...dbState,
      vaultItems: nextItems,
    };

    const nextShares =
      linkedPolicyIds.length > 0
        ? await rebuildSharesForPolicies(draftState, masterVaultKeyBytes, linkedPolicyIds)
        : dbState.nomineeKeyShares;

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      existingRecord ? 'VAULT_ITEM_UPDATED' : 'VAULT_ITEM_CREATED',
      `${existingRecord ? 'Re-encrypted' : 'Encrypted'} ${params.type} record (${encryptedRecord.id}) with fresh 256-bit AES-GCM DEK.`,
      nowMs
    );

    await commitState({
      ...draftState,
      nomineeKeyShares: nextShares,
      auditLogs: nextAudit,
    });
    showToast(
      existingRecord
        ? 'Vault record re-encrypted with fresh AES-256-GCM key.'
        : 'New vault record encrypted and saved.'
    );
  };

  const handleDeleteVaultItem = async (itemId: string) => {
    if (!dbState.user) return;
    const item = dbState.vaultItems.find((i) => i.id === itemId);
    if (item?.fileMeta) {
      await vaultRepository.deleteEncryptedBlob(item.fileMeta.blobId);
    }

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      'VAULT_ITEM_DELETED',
      `Deleted encrypted vault item (${itemId}) and purged associated key shares.`,
      nowMs
    );

    await commitState({
      ...dbState,
      vaultItems: dbState.vaultItems.filter((i) => i.id !== itemId),
      policyRules: dbState.policyRules.filter((r) => r.vaultItemId !== itemId),
      nomineeKeyShares: dbState.nomineeKeyShares.filter((s) => s.vaultItemId !== itemId),
      auditLogs: nextAudit,
    });
    showToast('Encrypted vault record deleted.');
  };

  // Nominee handlers
  const handleAddNominee = async (params: {
    name: string;
    email: string;
    phone: string;
    relationship: string;
    roleTag: string;
  }) => {
    if (!dbState.user) return;
    const newNom: NomineeRecord = {
      id: `nom_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: dbState.user.id,
      name: params.name,
      email: params.email,
      phone: params.phone,
      relationship: params.relationship,
      roleTag: params.roleTag,
      status: 'PENDING_KEY',
      lastVerifiedAt: null,
      invitedAt: nowMs,
    };

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      'NOMINEE_INVITED',
      `Registered nominee ${params.name} (${params.email}) — pending RSA-OAEP keypair setup.`,
      nowMs
    );

    await commitState({
      ...dbState,
      nominees: [...dbState.nominees, newNom],
      auditLogs: nextAudit,
    });
    showToast(`Invited ${params.name}. Complete keypair setup to arm Shamir shares.`);
  };

  const handleAcceptInviteGenerateKey = async (nomineeId: string, nomineePassphrase: string) => {
    if (!dbState.user || !masterVaultKeyBytes) return;
    const nom = dbState.nominees.find((n) => n.id === nomineeId);
    if (!nom) return;

    const generated = await generateNomineeKeyPair(nomineePassphrase);
    const nextNominees = dbState.nominees.map((n) =>
      n.id === nomineeId
        ? {
            ...n,
            publicKeyB64: generated.publicKeyB64,
            publicKeyFingerprint: generated.publicKeyFingerprint,
            encryptedPrivateKeyBackup: generated.encryptedPrivateKeyBackup,
            privateKeyBackupIvB64: generated.privateKeyBackupIvB64,
            privateKeyBackupSaltB64: generated.privateKeyBackupSaltB64,
            status: 'VERIFIED' as const,
            lastVerifiedAt: nowMs,
          }
        : n
    );

    const affectedPolicyIds = dbState.policies
      .filter((p) => p.assignedNomineeIds.includes(nomineeId))
      .map((p) => p.id);

    const draftState: VaultDatabaseState = {
      ...dbState,
      nominees: nextNominees,
    };
    const nextShares =
      affectedPolicyIds.length > 0
        ? await rebuildSharesForPolicies(draftState, masterVaultKeyBytes, affectedPolicyIds)
        : dbState.nomineeKeyShares;

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      nom.name,
      'NOMINEE',
      'NOMINEE_KEYPAIR_VERIFIED',
      `Generated 2048-bit RSA-OAEP keypair (fingerprint ${generated.publicKeyFingerprint}) and verified nominee onboarding.`,
      nowMs
    );

    await commitState({
      ...draftState,
      nomineeKeyShares: nextShares,
      auditLogs: nextAudit,
    });
    showToast(`${nom.name} verified with RSA-OAEP keypair.`);
  };

  const handleUpdateNomineeStatus = async (nomineeId: string, status: NomineeStatus) => {
    if (!dbState.user) return;
    const nom = dbState.nominees.find((n) => n.id === nomineeId);
    if (!nom) return;

    const nextNominees = dbState.nominees.map((n) =>
      n.id === nomineeId
        ? {
            ...n,
            status,
            lastVerifiedAt: status === 'VERIFIED' ? nowMs : n.lastVerifiedAt,
          }
        : n
    );

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      status === 'VERIFIED' ? 'NOMINEE_HEARTBEAT_VERIFIED' : 'NOMINEE_MARKED_UNREACHABLE',
      `Updated nominee ${nom.name} status to ${status}.`,
      nowMs
    );

    await commitState({
      ...dbState,
      nominees: nextNominees,
      auditLogs: nextAudit,
    });
    showToast(`${nom.name} marked ${status}.`);
  };

  const handleDeleteNominee = async (nomineeId: string) => {
    if (!dbState.user || !masterVaultKeyBytes) return;
    const nom = dbState.nominees.find((n) => n.id === nomineeId);
    const nextNominees = dbState.nominees.filter((n) => n.id !== nomineeId);
    const nextPolicies = dbState.policies.map((p) => ({
      ...p,
      assignedNomineeIds: p.assignedNomineeIds.filter((id) => id !== nomineeId),
    }));
    const nextRules = dbState.policyRules.map((r) => ({
      ...r,
      targetNomineeIds: r.targetNomineeIds.filter((id) => id !== nomineeId),
    }));

    const draftState: VaultDatabaseState = {
      ...dbState,
      nominees: nextNominees,
      policies: nextPolicies,
      policyRules: nextRules,
    };
    const nextShares = await rebuildSharesForPolicies(draftState, masterVaultKeyBytes);
    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      'NOMINEE_REMOVED',
      `Removed nominee ${nom?.name ?? nomineeId} and re-split remaining policy Shamir shares.`,
      nowMs
    );

    if (activePersona.kind === 'NOMINEE' && activePersona.nomineeId === nomineeId) {
      setActivePersona({ kind: 'OWNER' });
    }

    await commitState({
      ...draftState,
      nomineeKeyShares: nextShares,
      auditLogs: nextAudit,
    });
    showToast('Nominee removed and active policy shares recalculated.');
  };

  // Policy handlers
  const handleSavePolicy = async (
    policyData: Omit<
      ReleasePolicyRecord,
      'id' | 'userId' | 'state' | 'stateChangedAt' | 'alertsSentCount' | 'createdAt' | 'updatedAt'
    > & { id?: string },
    rulesData: Array<Omit<PolicyItemRule, 'id' | 'policyId'> & { id?: string }>
  ) => {
    if (!dbState.user || !masterVaultKeyBytes) return;
    const existing = policyData.id
      ? dbState.policies.find((p) => p.id === policyData.id)
      : undefined;
    const policyId =
      existing?.id ?? `pol_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;

    const savedPolicy: ReleasePolicyRecord = existing
      ? {
          ...existing,
          ...policyData,
          id: policyId,
          updatedAt: nowMs,
        }
      : {
          ...policyData,
          id: policyId,
          userId: dbState.user.id,
          state: 'ACTIVE',
          stateChangedAt: nowMs,
          alertsSentCount: 0,
          createdAt: nowMs,
          updatedAt: nowMs,
        };

    const nextPolicies = existing
      ? dbState.policies.map((p) => (p.id === policyId ? savedPolicy : p))
      : [...dbState.policies, savedPolicy];

    const newPolicyRules: PolicyItemRule[] = rulesData.map((r, idx) => ({
      ...r,
      id: r.id ?? `rule_${policyId}_${idx}_${nowMs}`,
      policyId,
    }));

    const nextRules = [
      ...dbState.policyRules.filter((r) => r.policyId !== policyId),
      ...newPolicyRules,
    ];

    const draftState: VaultDatabaseState = {
      ...dbState,
      policies: nextPolicies,
      policyRules: nextRules,
    };

    const nextShares = await rebuildSharesForPolicies(draftState, masterVaultKeyBytes, [policyId]);
    const policyShareCount = nextShares.filter((s) => s.policyId === policyId).length;

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      existing ? 'POLICY_UPDATED' : 'POLICY_CREATED',
      `${existing ? 'Updated' : 'Created'} policy "${savedPolicy.name}" (${newPolicyRules.length} item rules, ${policyShareCount} RSA-wrapped Shamir shares distributed).`,
      nowMs
    );

    await commitState({
      ...draftState,
      nomineeKeyShares: nextShares,
      auditLogs: nextAudit,
    });
    showToast(
      `Policy saved. Distributed ${policyShareCount} RSA-OAEP encrypted Shamir shares.`
    );
  };

  const handleDeletePolicy = async (policyId: string) => {
    if (!dbState.user) return;
    const pol = dbState.policies.find((p) => p.id === policyId);
    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      dbState.user.fullName,
      'OWNER',
      'POLICY_DELETED',
      `Deleted release policy "${pol?.name ?? policyId}".`,
      nowMs
    );
    await commitState({
      ...dbState,
      policies: dbState.policies.filter((p) => p.id !== policyId),
      policyRules: dbState.policyRules.filter((r) => r.policyId !== policyId),
      nomineeKeyShares: dbState.nomineeKeyShares.filter((s) => s.policyId !== policyId),
      auditLogs: nextAudit,
    });
    showToast('Release policy deleted.');
  };

  // Owner Check-In / Veto Override
  const handleOwnerCheckInOrVeto = async (isEmergencyVeto: boolean) => {
    if (!dbState.user) return;
    const res = applyOwnerVetoOrCheckIn(
      dbState.policies,
      dbState.claims,
      dbState.nominees,
      dbState.user.fullName,
      nowMs,
      isEmergencyVeto
    );

    let nextAudit = dbState.auditLogs;
    for (const ev of res.auditEvents) {
      nextAudit = await appendAuditEntry(
        nextAudit,
        dbState.user.id,
        ev.actor,
        ev.actorRole,
        ev.action,
        ev.details,
        ev.timestamp
      );
    }

    await commitState({
      ...dbState,
      user: {
        ...dbState.user,
        lastCheckInAt: nowMs,
        status: 'ACTIVE',
      },
      policies: res.updatedPolicies,
      claims: res.updatedClaims,
      notifications: [...res.notifications, ...dbState.notifications],
      auditLogs: nextAudit,
    });

    showToast(
      res.resetPoliciesCount > 0 || res.revokedClaimsCount > 0
        ? `Veto Override Verified: Reset ${res.resetPoliciesCount} policy(ies) to ACTIVE and revoked ${res.revokedClaimsCount} claim(s).`
        : 'Owner heartbeat check-in recorded; inactivity timers refreshed.'
    );
  };

  // Claim Portal handlers
  const handleInitiateClaim = async (params: {
    policyId: string;
    nomineeId: string;
    proofFileName: string;
    proofMimeType: string;
    proofDocHash: string;
    proofCategory: ProofCategory;
    ocrExtractedMeta: ProofExtractedMeta;
    legalAttestationStatement: string;
  }) => {
    if (!dbState.user) return;
    const nom = dbState.nominees.find((n) => n.id === params.nomineeId);
    const pol = dbState.policies.find((p) => p.id === params.policyId);
    if (!nom || !pol) return;

    const newClaim: ClaimSubmission = {
      id: `clm_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      policyId: params.policyId,
      initiatedByNomineeId: params.nomineeId,
      proofFileName: params.proofFileName,
      proofMimeType: params.proofMimeType,
      proofDocHash: params.proofDocHash,
      proofCategory: params.proofCategory,
      ocrExtractedMeta: params.ocrExtractedMeta,
      legalAttestationSigned: true,
      legalAttestationStatement: params.legalAttestationStatement,
      status: 'PENDING_QUORUM',
      vetoEndsAt: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    const nextPolicies = dbState.policies.map((p) =>
      p.id === params.policyId
        ? { ...p, state: 'CLAIM_UNDER_REVIEW' as const, stateChangedAt: nowMs, updatedAt: nowMs }
        : p
    );

    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      nom.name,
      'NOMINEE',
      'CLAIM_PROOF_SUBMITTED',
      `Uploaded ${params.ocrExtractedMeta.documentType} (${params.proofFileName}, SHA-256 ${params.proofDocHash.slice(0, 12)}…) and signed legal attestation for "${pol.name}".`,
      nowMs
    );

    await commitState({
      ...dbState,
      policies: nextPolicies,
      claims: [newClaim, ...dbState.claims],
      auditLogs: nextAudit,
    });
    showToast('Verification proof hashed & logged. Quorum voting is now open.');
  };

  const handleCastNomineeVote = async (params: {
    claimId: string;
    policyId: string;
    nomineeId: string;
    decision: 'APPROVE' | 'REJECT';
    submittedDecryptedSharesByItem: Record<string, string>;
    comment: string;
  }) => {
    if (!dbState.user) return;
    const nom = dbState.nominees.find((n) => n.id === params.nomineeId);
    const pol = dbState.policies.find((p) => p.id === params.policyId);
    const claim = dbState.claims.find((c) => c.id === params.claimId);
    if (!nom || !pol || !claim) return;

    const newVote: NomineeVote = {
      id: `vot_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      claimId: params.claimId,
      policyId: params.policyId,
      nomineeId: params.nomineeId,
      decision: params.decision,
      submittedDecryptedSharesByItem: params.submittedDecryptedSharesByItem,
      comment: params.comment,
      votedAt: nowMs,
    };

    const nextVotes = [
      ...dbState.votes.filter(
        (v) => !(v.claimId === params.claimId && v.nomineeId === params.nomineeId)
      ),
      newVote,
    ];

    const verifiedCount = dbState.nominees.filter(
      (n) =>
        pol.assignedNomineeIds.includes(n.id) &&
        n.status === 'VERIFIED' &&
        Boolean(n.publicKeyB64)
    ).length;

    const qEval = evaluateClaimQuorum(
      pol,
      claim,
      nextVotes,
      verifiedCount,
      dbState.user.fullName,
      dbState.user.email,
      dbState.user.phone,
      nowMs
    );

    let nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      nom.name,
      'NOMINEE',
      params.decision === 'APPROVE' ? 'NOMINEE_SHARE_RELEASED_APPROVE' : 'NOMINEE_CLAIM_REJECTED',
      `${nom.name} voted ${params.decision} on "${pol.name}" (${Object.keys(params.submittedDecryptedSharesByItem).length} Shamir shares unwrapped). Quorum progress: ${qEval.approvedCount}/${qEval.requiredK}.`,
      nowMs
    );

    for (const ev of qEval.auditEvents) {
      nextAudit = await appendAuditEntry(
        nextAudit,
        dbState.user.id,
        ev.actor,
        ev.actorRole,
        ev.action,
        ev.details,
        ev.timestamp
      );
    }

    await commitState({
      ...dbState,
      policies: dbState.policies.map((p) => (p.id === pol.id ? qEval.updatedPolicy : p)),
      claims: dbState.claims.map((c) => (c.id === claim.id ? qEval.updatedClaim : c)),
      votes: nextVotes,
      notifications: [...qEval.notifications, ...dbState.notifications],
      auditLogs: nextAudit,
    });

    showToast(
      qEval.quorumReached
        ? `Quorum reached (${qEval.approvedCount}/${qEval.requiredK})! Entered ${pol.vetoWindowDays}-day Owner Veto Cooling-Off Window.`
        : `Vote recorded (${qEval.approvedCount}/${qEval.requiredK} required shares submitted).`
    );
  };

  const handleBurnPublicConfession = async (ruleId: string, vaultItemId: string) => {
    if (!dbState.user) return;
    const nextRules = dbState.policyRules.map((r) =>
      r.id === ruleId ? { ...r, burnedAt: nowMs } : r
    );
    const nextItems = dbState.vaultItems.map((i) =>
      i.id === vaultItemId
        ? {
            ...i,
            encryptedTitleB64: 'BURNED_AFTER_READ',
            encryptedPayloadB64: 'BURNED_AFTER_READ',
            wrappedDekB64: 'BURNED_AFTER_READ',
            destroyedAfterRead: true,
            updatedAt: nowMs,
          }
        : i
    );
    const nextAudit = await appendAuditEntry(
      dbState.auditLogs,
      dbState.user.id,
      'Public Link Viewer',
      'PUBLIC_VIEWER',
      'PUBLIC_CONFESSION_BURNED',
      `One-time public confession (${vaultItemId}) read and cryptographically destroyed per Burn-After-Read policy.`,
      nowMs
    );

    await commitState({
      ...dbState,
      policyRules: nextRules,
      vaultItems: nextItems,
      auditLogs: nextAudit,
    });
    showToast('One-time confession permanently burned after reading.');
  };

  // Time-Machine handlers
  const handleAdvanceDays = async (days: number) => {
    const nextOffset = dbState.simulatedClockOffsetDays + days;
    const nextNowMs = Date.now() + nextOffset * MS_PER_DAY;
    const baseState: VaultDatabaseState = {
      ...dbState,
      simulatedClockOffsetDays: nextOffset,
    };
    const evaluated = await evaluateAllPoliciesAt(baseState, nextNowMs);
    await commitState(evaluated);
    showToast(`Simulated clock advanced +${days}d (total +${nextOffset}d).`);
  };

  const handleResetClock = async () => {
    await commitState({
      ...dbState,
      simulatedClockOffsetDays: 0,
    });
    showToast('Simulated clock reset to current time.');
  };

  const handleSelectPersona = (persona: ActivePersona) => {
    setActivePersona(persona);
    if (persona.kind !== 'OWNER') {
      setActiveSection('claims');
    }
  };

  if (authLoading || loadingInit) {
    return (
      <div className="min-h-screen bg-white text-slate-900 flex flex-col items-center justify-center gap-3">
        <AeternaLogo className="w-10 h-10" />
        <p className="text-xs font-mono text-slate-500">Loading Aeterna Vault...</p>
      </div>
    );
  }

  // Locked or uninitialized screen
  if (!dbState.user || !masterVaultKeyBytes) {
    if (showPreAuthAbout) {
      return (
        <MotionConfig reducedMotion="user">
          <div className="min-h-screen bg-white text-slate-900">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10">
              <AboutGuideView onBack={() => setShowPreAuthAbout(false)} />
            </div>
          </div>
        </MotionConfig>
      );
    }

    return (
      <MotionConfig reducedMotion="user">
        <VaultUnlockScreen
          existingUser={dbState.user}
          authUser={authUser ? { displayName: authUser.displayName, email: authUser.email } : null}
          authError={authError}
          syncError={syncError}
          onSignInWithGoogle={async () => {
            await signInWithGoogle();
          }}
          onSignOut={handleSignOut}
          onUnlockExisting={handleUnlockExisting}
          onCreateVault={handleCreateVault}
          onLoadDemoPersona={handleLoadDemoPersona}
          onResetVault={handleResetVault}
          onOpenAboutGuide={() => setShowPreAuthAbout(true)}
        />
      </MotionConfig>
    );
  }

  const inspectingItem = inspectingItemId
    ? decryptedItems.find((i) => i.record.id === inspectingItemId) ?? null
    : null;

  const sectionTransitionKey =
    activePersona.kind !== 'OWNER'
      ? `persona-${activePersona.kind}-${activePersona.kind === 'NOMINEE' ? activePersona.nomineeId : 'pub'}`
      : `owner-${activeSection}`;

  return (
    <MotionConfig reducedMotion="user">
      <AppShell
        user={dbState.user}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        activePersona={activePersona}
        nominees={dbState.nominees}
        policies={dbState.policies}
        unreadNotificationsCount={dbState.notifications.length}
        nowMs={nowMs}
        simulatedClockOffsetDays={dbState.simulatedClockOffsetDays}
        onOwnerCheckInOrVeto={handleOwnerCheckInOrVeto}
        onLockVault={handleLockVault}
        onSignOut={authUser ? handleSignOut : undefined}
        onSwitchToOwner={() => setActivePersona({ kind: 'OWNER' })}
      >
        {/* Localized error alert banner */}
        <AnimatePresence>
          {errorBanner && (
            <motion.div
              key={errorBanner}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              role="alert"
              className="mb-4 border border-red-200 bg-red-50 rounded-md px-4 py-2.5 text-xs text-red-800 flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">{errorBanner}</span>
              </span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                aria-label="Dismiss error"
                className="inline-flex items-center gap-1 text-red-600 hover:text-red-900 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Dismiss
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Subtle animated feedback banner */}
        <AnimatePresence>
          {statusBanner && (
            <motion.div
              key={statusBanner}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              role="status"
              aria-live="polite"
              className="mb-6 border border-slate-200 bg-white shadow-xs rounded-md px-4 py-2.5 text-xs text-slate-900 flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">{statusBanner}</span>
              </span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                aria-label="Dismiss notification"
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Dismiss
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={sectionTransitionKey}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
          >
            {activePersona.kind !== 'OWNER' || activeSection === 'claims' ? (
              <ClaimPortal
                user={dbState.user}
                activePersona={activePersona}
                policies={dbState.policies}
                policyRules={dbState.policyRules}
                vaultItems={dbState.vaultItems}
                nominees={dbState.nominees}
                nomineeKeyShares={dbState.nomineeKeyShares}
                claims={dbState.claims}
                votes={dbState.votes}
                nowMs={nowMs}
                onOwnerVetoOverride={() => handleOwnerCheckInOrVeto(true)}
                onInitiateClaim={handleInitiateClaim}
                onCastNomineeVote={handleCastNomineeVote}
                onBurnPublicConfession={handleBurnPublicConfession}
                onSwitchToNominee={(nomId) =>
                  handleSelectPersona({ kind: 'NOMINEE', nomineeId: nomId })
                }
                onSwitchToPublicViewer={() => handleSelectPersona({ kind: 'PUBLIC_VIEWER' })}
              />
            ) : activeSection === 'vault' ? (
              <VaultDashboard
                items={decryptedItems}
                policies={dbState.policies}
                policyRules={dbState.policyRules}
                nominees={dbState.nominees}
                nomineeKeyShares={dbState.nomineeKeyShares}
                onCreateItem={() => {
                  setEditingItem(null);
                  setShowItemModal(true);
                }}
                onInspectItem={(item) => setInspectingItemId(item.record.id)}
                onEditItem={(item) => {
                  setEditingItem(item);
                  setShowItemModal(true);
                }}
                onDeleteItem={handleDeleteVaultItem}
              />
            ) : activeSection === 'nominees' ? (
              <NomineeRegistry
                nominees={dbState.nominees}
                policies={dbState.policies}
                nomineeKeyShares={dbState.nomineeKeyShares}
                onAddNominee={handleAddNominee}
                onAcceptInviteGenerateKey={handleAcceptInviteGenerateKey}
                onUpdateNomineeStatus={handleUpdateNomineeStatus}
                onDeleteNominee={handleDeleteNominee}
              />
            ) : activeSection === 'policies' ? (
              <PolicyBuilder
                policies={dbState.policies}
                policyRules={dbState.policyRules}
                vaultItems={decryptedItems}
                nominees={dbState.nominees}
                nomineeKeyShares={dbState.nomineeKeyShares}
                claims={dbState.claims}
                lastCheckInAt={dbState.user.lastCheckInAt}
                nowMs={nowMs}
                onSavePolicy={handleSavePolicy}
                onDeletePolicy={handleDeletePolicy}
              />
            ) : activeSection === 'audit' ? (
              <AuditAndOutboxView
                user={dbState.user}
                nominees={dbState.nominees}
                policies={dbState.policies}
                vaultItemsCount={dbState.vaultItems.length}
                auditLogs={dbState.auditLogs}
                notifications={dbState.notifications}
              />
            ) : (
              <AboutGuideView
                onNavigateSection={(section) => {
                  setActivePersona({ kind: 'OWNER' });
                  setActiveSection(section);
                }}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </AppShell>

      {/* Modals */}
      <AnimatePresence>
        {showItemModal && (
          <VaultItemModal
            editingItem={editingItem}
            onClose={() => {
              setShowItemModal(false);
              setEditingItem(null);
            }}
            onSave={handleSaveVaultItem}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {inspectingItem && (
          <ItemInspectorModal
            item={inspectingItem}
            masterVaultKeyBytes={masterVaultKeyBytes}
            nomineeKeyShares={dbState.nomineeKeyShares}
            nominees={dbState.nominees}
            onClose={() => setInspectingItemId(null)}
          />
        )}
      </AnimatePresence>

      {/* Collapsible Escalation Time-Machine & Persona Switcher Drawer */}
      <TimeMachineDrawer
        nowMs={nowMs}
        simulatedClockOffsetDays={dbState.simulatedClockOffsetDays}
        activePersona={activePersona}
        nominees={dbState.nominees}
        policies={dbState.policies}
        notifications={dbState.notifications}
        onAdvanceDays={handleAdvanceDays}
        onResetClock={handleResetClock}
        onSelectPersona={handleSelectPersona}
        onOpenOutbox={() => {
          setActivePersona({ kind: 'OWNER' });
          setActiveSection('audit');
        }}
      />
    </MotionConfig>
  );
}

export default function App() {
  const [setupStatus, setSetupStatus] = useState<SetupStatusData | null>(null);
  const [setupChecked, setSetupChecked] = useState(false);

  const loadSetupStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/setup/status', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as SetupStatusData;
        setSetupStatus(data);
        if (
          data.initialized &&
          typeof window !== 'undefined' &&
          window.location.pathname.replace(/\/+$/, '').startsWith('/setup')
        ) {
          window.history.replaceState({}, '', '/');
        }
      } else {
        setSetupStatus({ initialized: true });
      }
    } catch {
      setSetupStatus({ initialized: true });
    } finally {
      setSetupChecked(true);
    }
  }, []);

  useEffect(() => {
    loadSetupStatus();
  }, [loadSetupStatus]);

  const handleSetupCompleted = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    setSetupStatus({ initialized: true });
  }, []);

  // Strict one-time gate: setup UI ONLY exists when the server is unconfigured.
  // Once initialized, setup can never appear again.
  if (setupChecked && setupStatus && setupStatus.initialized === false) {
    return (
      <MotionConfig reducedMotion="user">
        <FirstTimeSetupWizard
          status={setupStatus}
          onSetupCompleted={handleSetupCompleted}
        />
      </MotionConfig>
    );
  }

  return (
    <AuthProvider>
      <VaultApp />
    </AuthProvider>
  );
}
