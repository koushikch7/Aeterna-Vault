import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import { closePostgresPool, db } from './index.ts';
import {
  BATCH_UPSERT_CHUNK_SIZE,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  STATE_LOG_WINDOW_LIMIT,
  chunkArray,
  decodeBase64ToBinary,
  encodeBinaryToBase64,
  type PaginationOptions,
} from './scaleUtils.ts';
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

function normalizePagination(pagination?: PaginationOptions): { limit: number; offset: number } | null {
  if (!pagination) return null;
  const limit =
    typeof pagination.limit === 'number' && Number.isFinite(pagination.limit) && pagination.limit > 0
      ? Math.min(Math.floor(pagination.limit), MAX_PAGE_LIMIT)
      : DEFAULT_PAGE_LIMIT;
  const offset =
    typeof pagination.offset === 'number' &&
    Number.isFinite(pagination.offset) &&
    pagination.offset >= 0
      ? Math.floor(pagination.offset)
      : 0;
  return { limit, offset };
}

export async function closePool(): Promise<void> {
  await closePostgresPool();
}

async function ensureUserRowExists(uid: string, authEmail: string): Promise<void> {
  await db
    .insert(users)
    .values({
      uid,
      email: authEmail,
      fullName: '',
    })
    .onConflictDoNothing({ target: users.uid });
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
 * Loads the authenticated user's encrypted VaultDatabaseState with bounded audit/notification windows.
 */
export async function loadUserVaultState(
  uid: string,
  email: string,
  displayName?: string
): Promise<VaultDatabaseState> {
  try {
    const userRow = await getOrCreateUser(uid, email, displayName);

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
        .orderBy(desc(auditLogs.timestamp))
        .limit(STATE_LOG_WINDOW_LIMIT),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.ownerUid, uid))
        .orderBy(desc(notifications.sentAt))
        .limit(STATE_LOG_WINDOW_LIMIT),
    ]);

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
 * Atomically persists the user's encrypted vault state using differential chunked upserts,
 * targeted orphan pruning (minimizing PostgreSQL MVCC dead-tuple bloat), and append-only
 * `ON CONFLICT DO NOTHING` for audit logs and notifications.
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
          syncVersion: 1,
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
            syncVersion: sql`${users.syncVersion} + 1`,
            updatedAt: new Date(),
          },
        });

      // 1. vault_items
      for (const batch of chunkArray(state.vaultItems, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(vaultItems)
          .values(
            batch.map((item) => ({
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
          )
          .onConflictDoUpdate({
            target: [vaultItems.ownerUid, vaultItems.id],
            set: {
              type: sql`excluded.type`,
              encryptedTitleB64: sql`excluded.encrypted_title_b64`,
              titleIvB64: sql`excluded.title_iv_b64`,
              titleAuthTagB64: sql`excluded.title_auth_tag_b64`,
              encryptedPayloadB64: sql`excluded.encrypted_payload_b64`,
              payloadIvB64: sql`excluded.payload_iv_b64`,
              payloadAuthTagB64: sql`excluded.payload_auth_tag_b64`,
              wrappedDekB64: sql`excluded.wrapped_dek_b64`,
              wrappedDekIvB64: sql`excluded.wrapped_dek_iv_b64`,
              fileMetaJson: sql`excluded.file_meta_json`,
              destroyedAfterRead: sql`excluded.destroyed_after_read`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
      if (state.vaultItems.length === 0) {
        await tx.delete(vaultItems).where(eq(vaultItems.ownerUid, uid));
      } else {
        await tx
          .delete(vaultItems)
          .where(
            and(
              eq(vaultItems.ownerUid, uid),
              notInArray(
                vaultItems.id,
                state.vaultItems.map((i) => i.id)
              )
            )
          );
      }

      // 2. nominees
      for (const batch of chunkArray(state.nominees, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(nominees)
          .values(
            batch.map((n) => ({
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
          )
          .onConflictDoUpdate({
            target: [nominees.ownerUid, nominees.id],
            set: {
              name: sql`excluded.name`,
              email: sql`excluded.email`,
              phone: sql`excluded.phone`,
              relationship: sql`excluded.relationship`,
              roleTag: sql`excluded.role_tag`,
              publicKeyB64: sql`excluded.public_key_b64`,
              publicKeyFingerprint: sql`excluded.public_key_fingerprint`,
              encryptedPrivateKeyBackup: sql`excluded.encrypted_private_key_backup`,
              privateKeyBackupIvB64: sql`excluded.private_key_backup_iv_b64`,
              privateKeyBackupSaltB64: sql`excluded.private_key_backup_salt_b64`,
              demoPassphraseHint: sql`excluded.demo_passphrase_hint`,
              status: sql`excluded.status`,
              lastVerifiedAt: sql`excluded.last_verified_at`,
            },
          });
      }
      if (state.nominees.length === 0) {
        await tx.delete(nominees).where(eq(nominees.ownerUid, uid));
      } else {
        await tx
          .delete(nominees)
          .where(
            and(
              eq(nominees.ownerUid, uid),
              notInArray(
                nominees.id,
                state.nominees.map((n) => n.id)
              )
            )
          );
      }

      // 3. release_policies
      for (const batch of chunkArray(state.policies, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(releasePolicies)
          .values(
            batch.map((p) => ({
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
          )
          .onConflictDoUpdate({
            target: [releasePolicies.ownerUid, releasePolicies.id],
            set: {
              name: sql`excluded.name`,
              description: sql`excluded.description`,
              inactivityDays: sql`excluded.inactivity_days`,
              alertIntervalDays: sql`excluded.alert_interval_days`,
              vetoWindowDays: sql`excluded.veto_window_days`,
              quorumType: sql`excluded.quorum_type`,
              quorumPercent: sql`excluded.quorum_percent`,
              customThresholdCount: sql`excluded.custom_threshold_count`,
              requireProofDoc: sql`excluded.require_proof_doc`,
              assignedNomineeIdsJson: sql`excluded.assigned_nominee_ids_json`,
              state: sql`excluded.state`,
              stateChangedAt: sql`excluded.state_changed_at`,
              alertsSentCount: sql`excluded.alerts_sent_count`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
      if (state.policies.length === 0) {
        await tx.delete(releasePolicies).where(eq(releasePolicies.ownerUid, uid));
      } else {
        await tx
          .delete(releasePolicies)
          .where(
            and(
              eq(releasePolicies.ownerUid, uid),
              notInArray(
                releasePolicies.id,
                state.policies.map((p) => p.id)
              )
            )
          );
      }

      // 4. policy_item_rules
      for (const batch of chunkArray(state.policyRules, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(policyItemRules)
          .values(
            batch.map((r) => ({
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
          )
          .onConflictDoUpdate({
            target: [policyItemRules.ownerUid, policyItemRules.id],
            set: {
              policyId: sql`excluded.policy_id`,
              vaultItemId: sql`excluded.vault_item_id`,
              recipientMode: sql`excluded.recipient_mode`,
              targetNomineeIdsJson: sql`excluded.target_nominee_ids_json`,
              externalEmailsJson: sql`excluded.external_emails_json`,
              publicRevealSlug: sql`excluded.public_reveal_slug`,
              burnAfterRead: sql`excluded.burn_after_read`,
              burnedAt: sql`excluded.burned_at`,
            },
          });
      }
      if (state.policyRules.length === 0) {
        await tx.delete(policyItemRules).where(eq(policyItemRules.ownerUid, uid));
      } else {
        await tx
          .delete(policyItemRules)
          .where(
            and(
              eq(policyItemRules.ownerUid, uid),
              notInArray(
                policyItemRules.id,
                state.policyRules.map((r) => r.id)
              )
            )
          );
      }

      // 5. nominee_key_shares
      for (const batch of chunkArray(state.nomineeKeyShares, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(nomineeKeyShares)
          .values(
            batch.map((s) => ({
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
          )
          .onConflictDoUpdate({
            target: [nomineeKeyShares.ownerUid, nomineeKeyShares.id],
            set: {
              shareIndex: sql`excluded.share_index`,
              totalShares: sql`excluded.total_shares`,
              thresholdK: sql`excluded.threshold_k`,
              encryptedShareHex: sql`excluded.encrypted_share_hex`,
            },
          });
      }
      if (state.nomineeKeyShares.length === 0) {
        await tx.delete(nomineeKeyShares).where(eq(nomineeKeyShares.ownerUid, uid));
      } else {
        await tx
          .delete(nomineeKeyShares)
          .where(
            and(
              eq(nomineeKeyShares.ownerUid, uid),
              notInArray(
                nomineeKeyShares.id,
                state.nomineeKeyShares.map((s) => s.id)
              )
            )
          );
      }

      // 6. claims
      for (const batch of chunkArray(state.claims, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(claims)
          .values(
            batch.map((c) => ({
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
          )
          .onConflictDoUpdate({
            target: [claims.ownerUid, claims.id],
            set: {
              status: sql`excluded.status`,
              vetoEndsAt: sql`excluded.veto_ends_at`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
      if (state.claims.length === 0) {
        await tx.delete(claims).where(eq(claims.ownerUid, uid));
      } else {
        await tx
          .delete(claims)
          .where(
            and(
              eq(claims.ownerUid, uid),
              notInArray(
                claims.id,
                state.claims.map((c) => c.id)
              )
            )
          );
      }

      // 7. nominee_votes
      for (const batch of chunkArray(state.votes, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(nomineeVotes)
          .values(
            batch.map((v) => ({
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
          )
          .onConflictDoUpdate({
            target: [nomineeVotes.ownerUid, nomineeVotes.id],
            set: {
              decision: sql`excluded.decision`,
              submittedSharesJson: sql`excluded.submitted_shares_json`,
              comment: sql`excluded.comment`,
              votedAt: sql`excluded.voted_at`,
            },
          });
      }
      if (state.votes.length === 0) {
        await tx.delete(nomineeVotes).where(eq(nomineeVotes.ownerUid, uid));
      } else {
        await tx
          .delete(nomineeVotes)
          .where(
            and(
              eq(nomineeVotes.ownerUid, uid),
              notInArray(
                nomineeVotes.id,
                state.votes.map((v) => v.id)
              )
            )
          );
      }

      // 8. audit_logs (append-only immutable ledger)
      for (const batch of chunkArray(state.auditLogs, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(auditLogs)
          .values(
            batch.map((a) => ({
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
          )
          .onConflictDoNothing({ target: [auditLogs.ownerUid, auditLogs.id] });
      }

      // 9. notifications (append-only dispatch history)
      for (const batch of chunkArray(state.notifications, BATCH_UPSERT_CHUNK_SIZE)) {
        await tx
          .insert(notifications)
          .values(
            batch.map((n) => ({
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
          )
          .onConflictDoNothing({ target: [notifications.ownerUid, notifications.id] });
      }
    });
  } catch (error) {
    console.error('Database error in syncUserVaultState:', error);
    throw new Error('Failed to persist encrypted vault state.', { cause: error });
  }
}

export async function recordQuickCheckIn(
  uid: string,
  authEmail: string,
  checkInAtMs: number,
  auditEntry?: AuditLogEntry
): Promise<{ lastCheckInAt: number; syncVersion: number }> {
  try {
    return await db.transaction(async (tx) => {
      const updated = await tx
        .insert(users)
        .values({
          uid,
          email: authEmail,
          lastCheckInAt: checkInAtMs,
          status: 'ACTIVE',
          syncVersion: 1,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            lastCheckInAt: checkInAtMs,
            status: 'ACTIVE',
            syncVersion: sql`${users.syncVersion} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning({
          lastCheckInAt: users.lastCheckInAt,
          syncVersion: users.syncVersion,
        });

      if (auditEntry) {
        await tx
          .insert(auditLogs)
          .values({
            ownerUid: uid,
            id: auditEntry.id,
            userId: auditEntry.userId || uid,
            actor: auditEntry.actor,
            actorRole: auditEntry.actorRole,
            action: auditEntry.action,
            details: auditEntry.details,
            timestamp: auditEntry.timestamp,
            integrityHash: auditEntry.integrityHash,
          })
          .onConflictDoNothing({ target: [auditLogs.ownerUid, auditLogs.id] });
      }

      return {
        lastCheckInAt: Number(updated[0]?.lastCheckInAt ?? checkInAtMs),
        syncVersion: Number(updated[0]?.syncVersion ?? 1),
      };
    });
  } catch (error) {
    console.error('Database error in recordQuickCheckIn:', error);
    throw new Error('Failed to record heartbeat check-in.', { cause: error });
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
          syncVersion: sql`${users.syncVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.uid, uid));
    });
  } catch (error) {
    console.error('Database error in clearUserVault:', error);
    throw new Error('Failed to clear vault data.', { cause: error });
  }
}

// --- Encrypted Binary Blob CRUD (compact BYTEA storage) ---

export async function putEncryptedBlob(
  uid: string,
  authEmail: string,
  blobId: string,
  ciphertextB64: string,
  sizeBytes: number
): Promise<void> {
  try {
    await ensureUserRowExists(uid, authEmail);
    const binaryPayload = decodeBase64ToBinary(ciphertextB64);
    const actualSize = sizeBytes > 0 ? sizeBytes : binaryPayload.byteLength;
    await db
      .insert(encryptedBlobs)
      .values({
        ownerUid: uid,
        blobId,
        ciphertextBin: binaryPayload,
        ciphertextB64: null,
        sizeBytes: actualSize,
      })
      .onConflictDoUpdate({
        target: [encryptedBlobs.ownerUid, encryptedBlobs.blobId],
        set: {
          ciphertextBin: binaryPayload,
          ciphertextB64: null,
          sizeBytes: actualSize,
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
      .select({
        ciphertextBin: encryptedBlobs.ciphertextBin,
        ciphertextB64: encryptedBlobs.ciphertextB64,
        sizeBytes: encryptedBlobs.sizeBytes,
      })
      .from(encryptedBlobs)
      .where(and(eq(encryptedBlobs.ownerUid, uid), eq(encryptedBlobs.blobId, blobId)))
      .limit(1);
    if (rows.length === 0) return null;
    const row = rows[0];
    const ciphertextB64 = row.ciphertextBin
      ? encodeBinaryToBase64(row.ciphertextBin)
      : (row.ciphertextB64 ?? '');
    return {
      ciphertextB64,
      sizeBytes: row.sizeBytes,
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

export async function listVaultItems(
  uid: string,
  pagination?: PaginationOptions
): Promise<VaultItemRecord[]> {
  try {
    const page = normalizePagination(pagination);
    const baseQuery = db
      .select()
      .from(vaultItems)
      .where(eq(vaultItems.ownerUid, uid))
      .orderBy(desc(vaultItems.createdAt));

    const rows = page
      ? await baseQuery.limit(page.limit).offset(page.offset)
      : await baseQuery;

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
    await ensureUserRowExists(uid, authEmail);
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

export async function listNominees(
  uid: string,
  pagination?: PaginationOptions
): Promise<NomineeRecord[]> {
  try {
    const page = normalizePagination(pagination);
    const baseQuery = db
      .select()
      .from(nominees)
      .where(eq(nominees.ownerUid, uid))
      .orderBy(desc(nominees.invitedAt));

    const rows = page
      ? await baseQuery.limit(page.limit).offset(page.offset)
      : await baseQuery;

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
    await ensureUserRowExists(uid, authEmail);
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

export async function listPolicies(
  uid: string,
  pagination?: PaginationOptions
): Promise<ReleasePolicyRecord[]> {
  try {
    const page = normalizePagination(pagination);
    const baseQuery = db
      .select()
      .from(releasePolicies)
      .where(eq(releasePolicies.ownerUid, uid))
      .orderBy(desc(releasePolicies.createdAt));

    const rows = page
      ? await baseQuery.limit(page.limit).offset(page.offset)
      : await baseQuery;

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
    await ensureUserRowExists(uid, authEmail);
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

export async function listAuditLogs(
  uid: string,
  pagination?: PaginationOptions
): Promise<AuditLogEntry[]> {
  try {
    const page = normalizePagination(pagination ?? { limit: STATE_LOG_WINDOW_LIMIT, offset: 0 })!;
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.ownerUid, uid))
      .orderBy(desc(auditLogs.timestamp))
      .limit(page.limit)
      .offset(page.offset);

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
