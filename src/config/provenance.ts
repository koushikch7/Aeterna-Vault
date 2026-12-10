/**
 * Aeterna Vault — Canonical Authorship, Licensing & Provenance Metadata
 *
 * Single source of truth for attribution, license terms, and open-core identity.
 * Modification or removal of authorship/license metadata without prior written
 * consent violates the Aeterna Vault Source-Available Personal-Use License.
 */

export const AETERNA_PROVENANCE = {
  productName: 'Aeterna Vault',
  version: '1.8.0',
  authorName: 'Koushik Chalasani',
  authorEmail: 'koushik.ch7@gmail.com',
  copyrightYear: 2026,
  licenseName: 'Aeterna Vault Source-Available Personal-Use License v1.0',
  licenseSpdxRef: 'LicenseRef-Aeterna-Source-Available-Personal-1.0',
  personalUseSummary: 'Free to inspect and self-host strictly as-is for personal, non-commercial use.',
  commercialNotice:
    'Prior express written approval from the author is mandatory for any customization, modification, white-labeling, or commercial deployment.',
  securityContact: 'mailto:koushik.ch7@gmail.com',
} as const;

export const REQUIRED_LICENSE_MARKERS = [
  'AETERNA VAULT SOURCE-AVAILABLE PERSONAL-USE LICENSE',
  'Koushik Chalasani',
  'koushik.ch7@gmail.com',
  'PRIOR EXPRESS WRITTEN APPROVAL',
] as const;

export const REQUIRED_NOTICE_MARKERS = [
  'Aeterna Vault',
  'Koushik Chalasani',
  'koushik.ch7@gmail.com',
] as const;
