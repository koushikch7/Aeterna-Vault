/**
 * Aeterna Vault — Open-Core Private Extension Registry
 *
 * Allows the official hosted Aeterna Vault deployment (maintained in a separate
 * private repository) to attach managed commercial capabilities—such as
 * production SMS/WhatsApp/Voice Dead-Man's Switch delivery, RFC 3161 trusted
 * timestamping, notarized death-certificate verification, and hardware Passkey
 * attestation—without exposing proprietary cloud orchestration in the public
 * zero-knowledge core.
 *
 * Self-hosted personal deployments run cleanly with the default no-op providers.
 */

export interface EscalationDispatchRequest {
  ownerUid: string;
  policyId: string;
  recipientAddress: string;
  channels: Array<'EMAIL' | 'SMS' | 'WHATSAPP' | 'IN_APP'>;
  subject: string;
  body: string;
  severity: 'INFO' | 'WARNING' | 'URGENT' | 'CRITICAL' | 'VETO';
}

export interface EscalationDispatchResult {
  delivered: boolean;
  provider: string;
  referenceId?: string;
}

export interface TimestampAttestationResult {
  authority: string;
  tokenHex: string;
  attestedAtMs: number;
}

export interface AeternaCloudExtensions {
  /** Managed multi-channel escalation delivery (Twilio SMS, WhatsApp Business, DKIM Email) */
  dispatchEscalation?: (req: EscalationDispatchRequest) => Promise<EscalationDispatchResult>;
  /** RFC 3161 Trusted Timestamping Authority anchor for audit ledger head hashes */
  anchorAuditHash?: (ledgerHeadHash: string, ownerUid: string) => Promise<TimestampAttestationResult>;
  /** Managed legal proof verification / notary attestation hook */
  verifyProofCertificate?: (proofSha256Hex: string, category: string) => Promise<{
    verified: boolean;
    provider: string;
  }>;
}

let registeredExtensions: AeternaCloudExtensions = {};

export function registerCloudExtensions(extensions: AeternaCloudExtensions): void {
  registeredExtensions = { ...registeredExtensions, ...extensions };
}

export function getCloudExtensions(): Readonly<AeternaCloudExtensions> {
  return registeredExtensions;
}

export function hasManagedCloudExtensions(): boolean {
  return Boolean(
    registeredExtensions.dispatchEscalation ||
      registeredExtensions.anchorAuditHash ||
      registeredExtensions.verifyProofCertificate
  );
}
