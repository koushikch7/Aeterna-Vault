import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  claims,
  encryptedBlobs,
  nomineeKeyShares,
  nomineeVotes,
  nominees,
  notifications,
  policyItemRules,
  releasePolicies,
  users,
  vaultItems,
} from './schema.ts';
import type {
  AuditLogEntry,
  ClaimSubmission,
  NomineeKeyShare,
  NomineeRecord,
  NomineeVote,
  NotificationChannel,
  NotificationMessage,
  PolicyItemRule,
  ProofCategory,
  ProofExtractedMeta,
  QuorumType,
  RecipientMode,
  ReleasePolicyRecord,
  UserProfile,
  VaultDatabaseState,
  VaultItemFileMeta,
  VaultItemRecord,
  VaultItemType,
} from '../types/vault.ts';

function emptyVaultState(): VaultDatabaseState {
  return {
    version: 1,
    user: null,
    vaultItems: [],
    nominees: [],
    policies: [],
    policyRules: [],
    nomineeKeyShares: [],
    claims: [],
    votes: [],
    auditLogs: [],
    notifications: [],
    simulatedClockOffsetDays: 0,
  };
}

/**
 * Safely registers or updates the authenticated Firebase user in PostgreSQL using upsert.
 */
export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        fullName: fullName ?? '',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database error in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

/**
 * Loads the complete encrypted VaultDatabaseState for a given Firebase UID.
 */
export async function loadUserVaultState(
  uid: string,
  email: string,
  displayName?: string
): Promise<VaultDatabaseState> {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);

    const [
      itemRows,
      nomineeRows,
      policyRows,
      ruleRows,
      shareRows,
      claimRows,
      voteRows,
      auditRows,
      notificationRows,
    ] = await Promise.all([
      db
        .select()
        .from(vaultItems)
        .where(eq(vaultItems.ownerUid, uid))
        .orderBy(desc(vaultItems.createdAt)),
      db.select().from(nominees).where(eq(nominees.ownerUid, uid)),
      db.select().from(releasePolicies).where(eq(releasePolicies.ownerUid, uid)),
      db.select().from(policyItemRules).where(eq(policyItemRules.ownerUid, uid)),
      db.select().from(nomineeKeyShares).where(eq(nomineeKeyShares.ownerUid, uid)),
      db
        .select()
        .from(claims)
        .where(eq(claims.ownerUid, uid))
        .orderBy(desc(claims.createdAt)),
      db.select().from(nomineeVotes).where(eq(nomineeVotes.ownerUid, uid)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.ownerUid, uid))
        .orderBy(desc(auditLogs.timestamp)),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.ownerUid, uid))
        .orderBy(desc(notifications.sentAt)),
    ]);

    const userProfile: UserProfile | null =
      userRow &&
      userRow.vaultInitialized &&
      userRow.passwordAuthHash &&
      userRow.masterSaltB64 &&
      userRow.encryptedMasterVaultKey &&
      userRow.masterKeyIvB64 &&
      userRow.publicKeyB64
        ? {
            id: userRow.vaultUserId ?? uid,
            fullName: userRow.fullName || displayName || email.split('@')[0],
            email: userRow.email,
            phone: userRow.phone || '+1 (555) 010-0000',
            passwordAuthHash: userRow.passwordAuthHash,
            masterSaltB64: userRow.masterSaltB64,
            pbkdf2Iterations: userRow.pbkdf2Iterations,
            encryptedMasterVaultKey: userRow.encryptedMasterVaultKey,
            masterKeyIvB64: userRow.masterKeyIvB64,
            publicKeyB64: userRow.publicKeyB64,
            lastCheckInAt: Number(userRow.lastCheckInAt),
            status: (userRow.status as UserProfile['status']) ?? 'ACTIVE',
            createdAt: Number(userRow.vaultCreatedAt),
          }
        : null;

    if (!userProfile) {
      return emptyVaultState();
    }

    const mappedItems: VaultItemRecord[] = itemRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      type: r.type as VaultItemType,
      encryptedTitleB64: r.encryptedTitleB64,
      titleIvB64: r.titleIvB64,
      titleAuthTagB64: r.titleAuthTagB64,
      encryptedPayloadB64: r.encryptedPayloadB64,
      payloadIvB64: r.payloadIvB64,
      payloadAuthTagB64: r.payloadAuthTagB64,
      wrappedDekB64: r.wrappedDekB64,
      wrappedDekIvB64: r.wrappedDekIvB64,
      fileMeta: (r.fileMetaJson as VaultItemFileMeta | null) ?? undefined,
      destroyedAfterRead: r.destroyedAfterRead,
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));

    const mappedNominees: NomineeRecord[] = nomineeRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      email: r.email,
      phone: r.phone,
      relationship: r.relationship,
      roleTag: r.roleTag,
      publicKeyB64: r.publicKeyB64 ?? undefined,
      publicKeyFingerprint: r.publicKeyFingerprint ?? undefined,
      encryptedPrivateKeyBackup: r.encryptedPrivateKeyBackup ?? undefined,
      privateKeyBackupIvB64: r.privateKeyBackupIvB64 ?? undefined,
      privateKeyBackupSaltB64: r.privateKeyBackupSaltB64 ?? undefined,
      demoPassphraseHint: r.demoPassphraseHint ?? undefined,
      status: r.status as NomineeRecord['status'],
      lastVerifiedAt: r.lastVerifiedAt !== null ? Number(r.lastVerifiedAt) : null,
      invitedAt: Number(r.invitedAt),
    }));

    const mappedPolicies: ReleasePolicyRecord[] = policyRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      description: r.description,
      inactivityDays: r.inactivityDays,
      alertIntervalDays: r.alertIntervalDays,
      vetoWindowDays: r.vetoWindowDays,
      quorumType: r.quorumType as QuorumType,
      quorumPercent: r.quorumPercent,
      customThresholdCount: r.customThresholdCount,
      requireProofDoc: r.requireProofDoc,
      assignedNomineeIds: (r.assignedNomineeIdsJson as string[]) ?? [],
      state: r.state as ReleasePolicyRecord['state'],
      stateChangedAt: Number(r.stateChangedAt),
      alertsSentCount: r.alertsSentCount,
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));

    const mappedRules: PolicyItemRule[] = ruleRows.map((r) => ({
      id: r.id,
      policyId: r.policyId,
      vaultItemId: r.vaultItemId,
      recipientMode: r.recipientMode as RecipientMode,
      targetNomineeIds: (r.targetNomineeIdsJson as string[]) ?? [],
      externalEmails: (r.externalEmailsJson as string[]) ?? [],
      publicRevealSlug: r.publicRevealSlug ?? undefined,
      burnAfterRead: r.burnAfterRead,
      burnedAt: r.burnedAt !== null ? Number(r.burnedAt) : null,
    }));

    const mappedShares: NomineeKeyShare[] = shareRows.map((r) => ({
      id: r.id,
      policyId: r.policyId,
      vaultItemId: r.vaultItemId,
      nomineeId: r.nomineeId,
      shareIndex: r.shareIndex,
      totalShares: r.totalShares,
      thresholdK: r.thresholdK,
      encryptedShareHex: r.encryptedShareHex,
      createdAt: Number(r.createdAt),
    }));

    const mappedClaims: ClaimSubmission[] = claimRows.map((r) => ({
      id: r.id,
      policyId: r.policyId,
      initiatedByNomineeId: r.initiatedByNomineeId,
      proofFileName: r.proofFileName,
      proofMimeType: r.proofMimeType,
      proofDocHash: r.proofDocHash,
      proofCategory: r.proofCategory as ProofCategory,
      ocrExtractedMeta: r.ocrExtractedMetaJson as ProofExtractedMeta,
      legalAttestationSigned: r.legalAttestationSigned,
      legalAttestationStatement: r.legalAttestationStatement,
      status: r.status as ClaimSubmission['status'],
      vetoEndsAt: r.vetoEndsAt !== null ? Number(r.vetoEndsAt) : null,
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));

    const mappedVotes: NomineeVote[] = voteRows.map((r) => ({
      id: r.id,
      claimId: r.claimId,
      policyId: r.policyId,
      nomineeId: r.nomineeId,
      decision: r.decision as NomineeVote['decision'],
      submittedDecryptedSharesByItem: (r.submittedSharesJson as Record<string, string>) ?? {},
      comment: r.comment,
      votedAt: Number(r.votedAt),
    }));

    const mappedAudit: AuditLogEntry[] = auditRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      actor: r.actor,
      actorRole: r.actorRole as AuditLogEntry['actorRole'],
      action: r.action,
      details: r.details,
      timestamp: Number(r.timestamp),
      integrityHash: r.integrityHash,
    }));

    const mappedNotifications: NotificationMessage[] = notificationRows.map((r) => ({
      id: r.id,
      policyId: r.policyId ?? undefined,
      recipientName: r.recipientName,
      recipientAddress: r.recipientAddress,
      channels: (r.channelsJson as NotificationChannel[]) ?? ['EMAIL'],
      severity: r.severity as NotificationMessage['severity'],
      alertStep: (r.alertStep as 1 | 2 | 3 | 4 | null) ?? undefined,
      subject: r.subject,
      body: r.body,
      sentAt: Number(r.sentAt),
    }));

    return {
      version: 1,
      user: userProfile,
      vaultItems: mappedItems,
      nominees: mappedNominees,
      policies: mappedPolicies,
      policyRules: mappedRules,
      nomineeKeyShares: mappedShares,
      claims: mappedClaims,
      votes: mappedVotes,
      auditLogs: mappedAudit,
      notifications: mappedNotifications,
      simulatedClockOffsetDays: userRow.simulatedClockOffsetDays ?? 0,
    };
  } catch (error) {
    console.error('Database error in loadUserVaultState:', error);
    throw new Error('Failed to load encrypted vault state.', { cause: error });
  }
}

/**
 * Atomically persists the authenticated user's complete encrypted vault state in a PostgreSQL transaction.
 */
export async function syncUserVaultState(
  uid: string,
  authEmail: string,
  state: VaultDatabaseState
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const u = state.user;
      await tx
        .insert(users)
        .values({
          uid,
          email: u?.email || authEmail,
          fullName: u?.fullName ?? '',
          phone: u?.phone ?? '',
          vaultInitialized: Boolean(u),
          vaultUserId: u?.id ?? null,
          passwordAuthHash: u?.passwordAuthHash ?? null,
          masterSaltB64: u?.masterSaltB64 ?? null,
          pbkdf2Iterations: u?.pbkdf2Iterations ?? 600000,
          encryptedMasterVaultKey: u?.encryptedMasterVaultKey ?? null,
          masterKeyIvB64: u?.masterKeyIvB64 ?? null,
          publicKeyB64: u?.publicKeyB64 ?? null,
          lastCheckInAt: u?.lastCheckInAt ?? 0,
          status: u?.status ?? 'ACTIVE',
          simulatedClockOffsetDays: state.simulatedClockOffsetDays ?? 0,
          vaultCreatedAt: u?.createdAt ?? 0,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: u?.email || authEmail,
            fullName: u?.fullName ?? '',
            phone: u?.phone ?? '',
            vaultInitialized: Boolean(u),
            vaultUserId: u?.id ?? null,
            passwordAuthHash: u?.passwordAuthHash ?? null,
            masterSaltB64: u?.masterSaltB64 ?? null,
            pbkdf2Iterations: u?.pbkdf2Iterations ?? 600000,
            encryptedMasterVaultKey: u?.encryptedMasterVaultKey ?? null,
            masterKeyIvB64: u?.masterKeyIvB64 ?? null,
            publicKeyB64: u?.publicKeyB64 ?? null,
            lastCheckInAt: u?.lastCheckInAt ?? 0,
            status: u?.status ?? 'ACTIVE',
            simulatedClockOffsetDays: state.simulatedClockOffsetDays ?? 0,
            vaultCreatedAt: u?.createdAt ?? 0,
            updatedAt: new Date(),
          },
        });

      // Replace relational child sets atomically for this ownerUid
      await tx.delete(vaultItems).where(eq(vaultItems.ownerUid, uid));
      await tx.delete(nominees).where(eq(nominees.ownerUid, uid));
      await tx.delete(releasePolicies).where(eq(releasePolicies.ownerUid, uid));
      await tx.delete(policyItemRules).where(eq(policyItemRules.ownerUid, uid));
      await tx.delete(nomineeKeyShares).where(eq(nomineeKeyShares.ownerUid, uid));
      await tx.delete(claims).where(eq(claims.ownerUid, uid));
      await tx.delete(nomineeVotes).where(eq(nomineeVotes.ownerUid, uid));
      await tx.delete(auditLogs).where(eq(auditLogs.ownerUid, uid));
      await tx.delete(notifications).where(eq(notifications.ownerUid, uid));

      if (state.vaultItems.length > 0) {
        await tx.insert(vaultItems).values(
          state.vaultItems.map((item) => ({
            ownerUid: uid,
            id: item.id,
            userId: item.userId,
            type: item.type,
            encryptedTitleB64: item.encryptedTitleB64,
            titleIvB64: item.titleIvB64,
            titleAuthTagB64: item.titleAuthTagB64,
            encryptedPayloadB64: item.encryptedPayloadB64,
            payloadIvB64: item.payloadIvB64,
            payloadAuthTagB64: item.payloadAuthTagB64,
            wrappedDekB64: item.wrappedDekB64,
            wrappedDekIvB64: item.wrappedDekIvB64,
            fileMetaJson: item.fileMeta ?? null,
            destroyedAfterRead: Boolean(item.destroyedAfterRead),
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          }))
        );
      }

      if (state.nominees.length > 0) {
        await tx.insert(nominees).values(
          state.nominees.map((n) => ({
            ownerUid: uid,
            id: n.id,
            userId: n.userId,
            name: n.name,
            email: n.email,
            phone: n.phone,
            relationship: n.relationship,
            roleTag: n.roleTag,
            publicKeyB64: n.publicKeyB64 ?? null,
            publicKeyFingerprint: n.publicKeyFingerprint ?? null,
            encryptedPrivateKeyBackup: n.encryptedPrivateKeyBackup ?? null,
            privateKeyBackupIvB64: n.privateKeyBackupIvB64 ?? null,
            privateKeyBackupSaltB64: n.privateKeyBackupSaltB64 ?? null,
            demoPassphraseHint: n.demoPassphraseHint ?? null,
            status: n.status,
            lastVerifiedAt: n.lastVerifiedAt,
            invitedAt: n.invitedAt,
          }))
        );
      }

      if (state.policies.length > 0) {
        await tx.insert(releasePolicies).values(
          state.policies.map((p) => ({
            ownerUid: uid,
            id: p.id,
            userId: p.userId,
            name: p.name,
            description: p.description,
            inactivityDays: p.inactivityDays,
            alertIntervalDays: p.alertIntervalDays,
            vetoWindowDays: p.vetoWindowDays,
            quorumType: p.quorumType,
            quorumPercent: p.quorumPercent,
            customThresholdCount: p.customThresholdCount,
            requireProofDoc: p.requireProofDoc,
            assignedNomineeIdsJson: p.assignedNomineeIds,
            state: p.state,
            stateChangedAt: p.stateChangedAt,
            alertsSentCount: p.alertsSentCount,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          }))
        );
      }

      if (state.policyRules.length > 0) {
        await tx.insert(policyItemRules).values(
          state.policyRules.map((r) => ({
            ownerUid: uid,
            id: r.id,
            policyId: r.policyId,
            vaultItemId: r.vaultItemId,
            recipientMode: r.recipientMode,
            targetNomineeIdsJson: r.targetNomineeIds,
            externalEmailsJson: r.externalEmails,
            publicRevealSlug: r.publicRevealSlug ?? null,
            burnAfterRead: r.burnAfterRead,
            burnedAt: r.burnedAt ?? null,
          }))
        );
      }

      if (state.nomineeKeyShares.length > 0) {
        await tx.insert(nomineeKeyShares).values(
          state.nomineeKeyShares.map((s) => ({
            ownerUid: uid,
            id: s.id,
            policyId: s.policyId,
            vaultItemId: s.vaultItemId,
            nomineeId: s.nomineeId,
            shareIndex: s.shareIndex,
            totalShares: s.totalShares,
            thresholdK: s.thresholdK,
            encryptedShareHex: s.encryptedShareHex,
            createdAt: s.createdAt,
          }))
        );
      }

      if (state.claims.length > 0) {
        await tx.insert(claims).values(
          state.claims.map((c) => ({
            ownerUid: uid,
            id: c.id,
            policyId: c.policyId,
            initiatedByNomineeId: c.initiatedByNomineeId,
            proofFileName: c.proofFileName,
            proofMimeType: c.proofMimeType,
            proofDocHash: c.proofDocHash,
            proofCategory: c.proofCategory,
            ocrExtractedMetaJson: c.ocrExtractedMeta,
            legalAttestationSigned: c.legalAttestationSigned,
            legalAttestationStatement: c.legalAttestationStatement,
            status: c.status,
            vetoEndsAt: c.vetoEndsAt,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
          }))
        );
      }

      if (state.votes.length > 0) {
        await tx.insert(nomineeVotes).values(
          state.votes.map((v) => ({
            ownerUid: uid,
            id: v.id,
            claimId: v.claimId,
            policyId: v.policyId,
            nomineeId: v.nomineeId,
            decision: v.decision,
            submittedSharesJson: v.submittedDecryptedSharesByItem,
            comment: v.comment,
            votedAt: v.votedAt,
          }))
        );
      }

      if (state.auditLogs.length > 0) {
        await tx.insert(auditLogs).values(
          state.auditLogs.map((a) => ({
            ownerUid: uid,
            id: a.id,
            userId: a.userId,
            actor: a.actor,
            actorRole: a.actorRole,
            action: a.action,
            details: a.details,
            timestamp: a.timestamp,
            integrityHash: a.integrityHash,
          }))
        );
      }

      if (state.notifications.length > 0) {
        await tx.insert(notifications).values(
          state.notifications.map((n) => ({
            ownerUid: uid,
            id: n.id,
            policyId: n.policyId ?? null,
            recipientName: n.recipientName,
            recipientAddress: n.recipientAddress,
            channelsJson: n.channels,
            severity: n.severity,
            alertStep: n.alertStep ?? null,
            subject: n.subject,
            body: n.body,
            sentAt: n.sentAt,
          }))
        );
      }
    });
  } catch (error) {
    console.error('Database error in syncUserVaultState:', error);
    throw new Error('Failed to persist encrypted vault state.', { cause: error });
  }
}

export async function clearUserVault(uid: string): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(vaultItems).where(eq(vaultItems.ownerUid, uid));
      await tx.delete(encryptedBlobs).where(eq(encryptedBlobs.ownerUid, uid));
      await tx.delete(nominees).where(eq(nominees.ownerUid, uid));
      await tx.delete(releasePolicies).where(eq(releasePolicies.ownerUid, uid));
      await tx.delete(policyItemRules).where(eq(policyItemRules.ownerUid, uid));
      await tx.delete(nomineeKeyShares).where(eq(nomineeKeyShares.ownerUid, uid));
      await tx.delete(claims).where(eq(claims.ownerUid, uid));
      await tx.delete(nomineeVotes).where(eq(nomineeVotes.ownerUid, uid));
      await tx.delete(auditLogs).where(eq(auditLogs.ownerUid, uid));
      await tx.delete(notifications).where(eq(notifications.ownerUid, uid));
      await tx
        .update(users)
        .set({
          vaultInitialized: false,
          vaultUserId: null,
          passwordAuthHash: null,
          masterSaltB64: null,
          encryptedMasterVaultKey: null,
          masterKeyIvB64: null,
          publicKeyB64: null,
          lastCheckInAt: 0,
          status: 'ACTIVE',
          simulatedClockOffsetDays: 0,
          vaultCreatedAt: 0,
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid));
    });
  } catch (error) {
    console.error('Database error in clearUserVault:', error);
    throw new Error('Failed to clear vault data.', { cause: error });
  }
}

// --- Encrypted Binary Blob CRUD ---

export async function putEncryptedBlob(
  uid: string,
  authEmail: string,
  blobId: string,
  ciphertextB64: string,
  sizeBytes: number
): Promise<void> {
  try {
    await getOrCreateUser(uid, authEmail);
    await db
      .insert(encryptedBlobs)
      .values({
        ownerUid: uid,
        blobId,
        ciphertextB64,
        sizeBytes,
      })
      .onConflictDoUpdate({
        target: [encryptedBlobs.ownerUid, encryptedBlobs.blobId],
        set: {
          ciphertextB64,
          sizeBytes,
        },
      });
  } catch (error) {
    console.error('Database error in putEncryptedBlob:', error);
    throw new Error('Failed to store encrypted document blob.', { cause: error });
  }
}

export async function getEncryptedBlob(
  uid: string,
  blobId: string
): Promise<{ ciphertextB64: string; sizeBytes: number } | null> {
  try {
    const rows = await db
      .select()
      .from(encryptedBlobs)
      .where(and(eq(encryptedBlobs.ownerUid, uid), eq(encryptedBlobs.blobId, blobId)))
      .limit(1);
    if (rows.length === 0) return null;
    return {
      ciphertextB64: rows[0].ciphertextB64,
      sizeBytes: rows[0].sizeBytes,
    };
  } catch (error) {
    console.error('Database error in getEncryptedBlob:', error);
    throw new Error('Failed to load encrypted document blob.', { cause: error });
  }
}

export async function deleteEncryptedBlobRecord(uid: string, blobId: string): Promise<void> {
  try {
    await db
      .delete(encryptedBlobs)
      .where(and(eq(encryptedBlobs.ownerUid, uid), eq(encryptedBlobs.blobId, blobId)));
  } catch (error) {
    console.error('Database error in deleteEncryptedBlobRecord:', error);
    throw new Error('Failed to delete encrypted document blob.', { cause: error });
  }
}

// --- Granular Vault Item CRUD ---

export async function listVaultItems(uid: string): Promise<VaultItemRecord[]> {
  try {
    const rows = await db
      .select()
      .from(vaultItems)
      .where(eq(vaultItems.ownerUid, uid))
      .orderBy(desc(vaultItems.createdAt));

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      type: r.type as VaultItemType,
      encryptedTitleB64: r.encryptedTitleB64,
      titleIvB64: r.titleIvB64,
      titleAuthTagB64: r.titleAuthTagB64,
      encryptedPayloadB64: r.encryptedPayloadB64,
      payloadIvB64: r.payloadIvB64,
      payloadAuthTagB64: r.payloadAuthTagB64,
      wrappedDekB64: r.wrappedDekB64,
      wrappedDekIvB64: r.wrappedDekIvB64,
      fileMeta: (r.fileMetaJson as VaultItemFileMeta | null) ?? undefined,
      destroyedAfterRead: r.destroyedAfterRead,
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));
  } catch (error) {
    console.error('Database error in listVaultItems:', error);
    throw new Error('Failed to fetch vault items.', { cause: error });
  }
}

export async function upsertVaultItem(
  uid: string,
  authEmail: string,
  item: VaultItemRecord
): Promise<VaultItemRecord> {
  try {
    await getOrCreateUser(uid, authEmail);
    await db
      .insert(vaultItems)
      .values({
        ownerUid: uid,
        id: item.id,
        userId: item.userId || uid,
        type: item.type,
        encryptedTitleB64: item.encryptedTitleB64,
        titleIvB64: item.titleIvB64,
        titleAuthTagB64: item.titleAuthTagB64,
        encryptedPayloadB64: item.encryptedPayloadB64,
        payloadIvB64: item.payloadIvB64,
        payloadAuthTagB64: item.payloadAuthTagB64,
        wrappedDekB64: item.wrappedDekB64,
        wrappedDekIvB64: item.wrappedDekIvB64,
        fileMetaJson: item.fileMeta ?? null,
        destroyedAfterRead: Boolean(item.destroyedAfterRead),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })
      .onConflictDoUpdate({
        target: [vaultItems.ownerUid, vaultItems.id],
        set: {
          type: item.type,
          encryptedTitleB64: item.encryptedTitleB64,
          titleIvB64: item.titleIvB64,
          titleAuthTagB64: item.titleAuthTagB64,
          encryptedPayloadB64: item.encryptedPayloadB64,
          payloadIvB64: item.payloadIvB64,
          payloadAuthTagB64: item.payloadAuthTagB64,
          wrappedDekB64: item.wrappedDekB64,
          wrappedDekIvB64: item.wrappedDekIvB64,
          fileMetaJson: item.fileMeta ?? null,
          destroyedAfterRead: Boolean(item.destroyedAfterRead),
          updatedAt: item.updatedAt,
        },
      });
    return item;
  } catch (error) {
    console.error('Database error in upsertVaultItem:', error);
    throw new Error('Failed to save encrypted vault item.', { cause: error });
  }
}

export async function deleteVaultItem(uid: string, itemId: string): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx
        .delete(vaultItems)
        .where(and(eq(vaultItems.ownerUid, uid), eq(vaultItems.id, itemId)));
      await tx
        .delete(policyItemRules)
        .where(and(eq(policyItemRules.ownerUid, uid), eq(policyItemRules.vaultItemId, itemId)));
      await tx
        .delete(nomineeKeyShares)
        .where(and(eq(nomineeKeyShares.ownerUid, uid), eq(nomineeKeyShares.vaultItemId, itemId)));
    });
  } catch (error) {
    console.error('Database error in deleteVaultItem:', error);
    throw new Error('Failed to delete vault item.', { cause: error });
  }
}

// --- Granular Nominee CRUD ---

export async function listNominees(uid: string): Promise<NomineeRecord[]> {
  try {
    const rows = await db.select().from(nominees).where(eq(nominees.ownerUid, uid));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      email: r.email,
      phone: r.phone,
      relationship: r.relationship,
      roleTag: r.roleTag,
      publicKeyB64: r.publicKeyB64 ?? undefined,
      publicKeyFingerprint: r.publicKeyFingerprint ?? undefined,
      encryptedPrivateKeyBackup: r.encryptedPrivateKeyBackup ?? undefined,
      privateKeyBackupIvB64: r.privateKeyBackupIvB64 ?? undefined,
      privateKeyBackupSaltB64: r.privateKeyBackupSaltB64 ?? undefined,
      demoPassphraseHint: r.demoPassphraseHint ?? undefined,
      status: r.status as NomineeRecord['status'],
      lastVerifiedAt: r.lastVerifiedAt !== null ? Number(r.lastVerifiedAt) : null,
      invitedAt: Number(r.invitedAt),
    }));
  } catch (error) {
    console.error('Database error in listNominees:', error);
    throw new Error('Failed to fetch nominees.', { cause: error });
  }
}

export async function upsertNominee(
  uid: string,
  authEmail: string,
  nom: NomineeRecord
): Promise<NomineeRecord> {
  try {
    await getOrCreateUser(uid, authEmail);
    await db
      .insert(nominees)
      .values({
        ownerUid: uid,
        id: nom.id,
        userId: nom.userId || uid,
        name: nom.name,
        email: nom.email,
        phone: nom.phone,
        relationship: nom.relationship,
        roleTag: nom.roleTag,
        publicKeyB64: nom.publicKeyB64 ?? null,
        publicKeyFingerprint: nom.publicKeyFingerprint ?? null,
        encryptedPrivateKeyBackup: nom.encryptedPrivateKeyBackup ?? null,
        privateKeyBackupIvB64: nom.privateKeyBackupIvB64 ?? null,
        privateKeyBackupSaltB64: nom.privateKeyBackupSaltB64 ?? null,
        demoPassphraseHint: nom.demoPassphraseHint ?? null,
        status: nom.status,
        lastVerifiedAt: nom.lastVerifiedAt,
        invitedAt: nom.invitedAt,
      })
      .onConflictDoUpdate({
        target: [nominees.ownerUid, nominees.id],
        set: {
          name: nom.name,
          email: nom.email,
          phone: nom.phone,
          relationship: nom.relationship,
          roleTag: nom.roleTag,
          publicKeyB64: nom.publicKeyB64 ?? null,
          publicKeyFingerprint: nom.publicKeyFingerprint ?? null,
          encryptedPrivateKeyBackup: nom.encryptedPrivateKeyBackup ?? null,
          privateKeyBackupIvB64: nom.privateKeyBackupIvB64 ?? null,
          privateKeyBackupSaltB64: nom.privateKeyBackupSaltB64 ?? null,
          status: nom.status,
          lastVerifiedAt: nom.lastVerifiedAt,
        },
      });
    return nom;
  } catch (error) {
    console.error('Database error in upsertNominee:', error);
    throw new Error('Failed to save nominee.', { cause: error });
  }
}

export async function deleteNominee(uid: string, nomineeId: string): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx
        .delete(nominees)
        .where(and(eq(nominees.ownerUid, uid), eq(nominees.id, nomineeId)));
      await tx
        .delete(nomineeKeyShares)
        .where(and(eq(nomineeKeyShares.ownerUid, uid), eq(nomineeKeyShares.nomineeId, nomineeId)));
    });
  } catch (error) {
    console.error('Database error in deleteNominee:', error);
    throw new Error('Failed to delete nominee.', { cause: error });
  }
}

// --- Granular Release Policy CRUD ---

export async function listPolicies(uid: string): Promise<ReleasePolicyRecord[]> {
  try {
    const rows = await db.select().from(releasePolicies).where(eq(releasePolicies.ownerUid, uid));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      name: r.name,
      description: r.description,
      inactivityDays: r.inactivityDays,
      alertIntervalDays: r.alertIntervalDays,
      vetoWindowDays: r.vetoWindowDays,
      quorumType: r.quorumType as QuorumType,
      quorumPercent: r.quorumPercent,
      customThresholdCount: r.customThresholdCount,
      requireProofDoc: r.requireProofDoc,
      assignedNomineeIds: (r.assignedNomineeIdsJson as string[]) ?? [],
      state: r.state as ReleasePolicyRecord['state'],
      stateChangedAt: Number(r.stateChangedAt),
      alertsSentCount: r.alertsSentCount,
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }));
  } catch (error) {
    console.error('Database error in listPolicies:', error);
    throw new Error('Failed to fetch release policies.', { cause: error });
  }
}

export async function upsertPolicy(
  uid: string,
  authEmail: string,
  policy: ReleasePolicyRecord
): Promise<ReleasePolicyRecord> {
  try {
    await getOrCreateUser(uid, authEmail);
    await db
      .insert(releasePolicies)
      .values({
        ownerUid: uid,
        id: policy.id,
        userId: policy.userId || uid,
        name: policy.name,
        description: policy.description,
        inactivityDays: policy.inactivityDays,
        alertIntervalDays: policy.alertIntervalDays,
        vetoWindowDays: policy.vetoWindowDays,
        quorumType: policy.quorumType,
        quorumPercent: policy.quorumPercent,
        customThresholdCount: policy.customThresholdCount,
        requireProofDoc: policy.requireProofDoc,
        assignedNomineeIdsJson: policy.assignedNomineeIds,
        state: policy.state,
        stateChangedAt: policy.stateChangedAt,
        alertsSentCount: policy.alertsSentCount,
        createdAt: policy.createdAt,
        updatedAt: policy.updatedAt,
      })
      .onConflictDoUpdate({
        target: [releasePolicies.ownerUid, releasePolicies.id],
        set: {
          name: policy.name,
          description: policy.description,
          inactivityDays: policy.inactivityDays,
          alertIntervalDays: policy.alertIntervalDays,
          vetoWindowDays: policy.vetoWindowDays,
          quorumType: policy.quorumType,
          quorumPercent: policy.quorumPercent,
          customThresholdCount: policy.customThresholdCount,
          requireProofDoc: policy.requireProofDoc,
          assignedNomineeIdsJson: policy.assignedNomineeIds,
          state: policy.state,
          stateChangedAt: policy.stateChangedAt,
          alertsSentCount: policy.alertsSentCount,
          updatedAt: policy.updatedAt,
        },
      });
    return policy;
  } catch (error) {
    console.error('Database error in upsertPolicy:', error);
    throw new Error('Failed to save release policy.', { cause: error });
  }
}

export async function deletePolicy(uid: string, policyId: string): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx
        .delete(releasePolicies)
        .where(and(eq(releasePolicies.ownerUid, uid), eq(releasePolicies.id, policyId)));
      await tx
        .delete(policyItemRules)
        .where(and(eq(policyItemRules.ownerUid, uid), eq(policyItemRules.policyId, policyId)));
      await tx
        .delete(nomineeKeyShares)
        .where(and(eq(nomineeKeyShares.ownerUid, uid), eq(nomineeKeyShares.policyId, policyId)));
    });
  } catch (error) {
    console.error('Database error in deletePolicy:', error);
    throw new Error('Failed to delete release policy.', { cause: error });
  }
}

export async function listAuditLogs(uid: string): Promise<AuditLogEntry[]> {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.ownerUid, uid))
      .orderBy(desc(auditLogs.timestamp));

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      actor: r.actor,
      actorRole: r.actorRole as AuditLogEntry['actorRole'],
      action: r.action,
      details: r.details,
      timestamp: Number(r.timestamp),
      integrityHash: r.integrityHash,
    }));
  } catch (error) {
    console.error('Database error in listAuditLogs:', error);
    throw new Error('Failed to fetch audit logs.', { cause: error });
  }
}
