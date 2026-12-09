import type {
  DecryptedVaultItem,
  NomineeKeyShare,
  NomineeRecord,
  PolicyItemRule,
  ReleasePolicyRecord,
  VaultItemType,
} from '../types/vault';

export interface VaultCategoryBreakdown {
  type: VaultItemType;
  label: string;
  count: number;
  percentage: number;
  color: string;
  trackColor: string;
}

export interface VaultOverviewMetrics {
  totalItems: number;
  armedItems: number;
  armedPercent: number;
  totalShares: number;
  verifiedNominees: number;
  totalNominees: number;
  categories: VaultCategoryBreakdown[];
}

export interface PassphraseStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Empty' | 'Weak' | 'Fair' | 'Strong' | 'Vault-Grade';
  entropyBits: number;
  hasLength: boolean;
  hasMixedCase: boolean;
  hasNumberOrSymbol: boolean;
}

const CATEGORY_META: Array<{
  type: VaultItemType;
  label: string;
  color: string;
  trackColor: string;
}> = [
  { type: 'SECRET', label: 'Secrets', color: '#1D4ED8', trackColor: '#EFF6FF' },
  { type: 'DOCUMENT', label: 'Documents', color: '#0F172A', trackColor: '#F1F5F9' },
  { type: 'NOTE', label: 'Private Notes', color: '#0D9488', trackColor: '#F0FDFA' },
  { type: 'CONFESSION', label: 'Confessions', color: '#D97706', trackColor: '#FFFBEB' },
];

export function computeVaultOverviewMetrics(
  items: DecryptedVaultItem[],
  nomineeKeyShares: NomineeKeyShare[],
  nominees: NomineeRecord[]
): VaultOverviewMetrics {
  const totalItems = items.length;
  const armedItemIds = new Set(nomineeKeyShares.map((s) => s.vaultItemId));
  const armedItems = items.filter((item) => armedItemIds.has(item.record.id)).length;
  const armedPercent = totalItems > 0 ? Math.round((armedItems / totalItems) * 100) : 0;

  const countsByType: Record<VaultItemType, number> = {
    SECRET: 0,
    NOTE: 0,
    DOCUMENT: 0,
    CONFESSION: 0,
  };
  for (const item of items) {
    countsByType[item.record.type] += 1;
  }

  const categories: VaultCategoryBreakdown[] = CATEGORY_META.map((meta) => {
    const count = countsByType[meta.type];
    const percentage = totalItems > 0 ? Math.round((count / totalItems) * 100) : 0;
    return {
      ...meta,
      count,
      percentage,
    };
  });

  const verifiedNominees = nominees.filter(
    (n) => n.status === 'VERIFIED' && Boolean(n.publicKeyB64)
  ).length;

  return {
    totalItems,
    armedItems,
    armedPercent,
    totalShares: nomineeKeyShares.length,
    verifiedNominees,
    totalNominees: nominees.length,
    categories,
  };
}

export function evaluatePassphraseStrength(passphrase: string): PassphraseStrengthResult {
  if (!passphrase) {
    return {
      score: 0,
      label: 'Empty',
      entropyBits: 0,
      hasLength: false,
      hasMixedCase: false,
      hasNumberOrSymbol: false,
    };
  }

  const hasLower = /[a-z]/.test(passphrase);
  const hasUpper = /[A-Z]/.test(passphrase);
  const hasDigit = /\d/.test(passphrase);
  const hasSymbol = /[^A-Za-z0-9]/.test(passphrase);

  let charsetSize = 0;
  if (hasLower) charsetSize += 26;
  if (hasUpper) charsetSize += 26;
  if (hasDigit) charsetSize += 10;
  if (hasSymbol) charsetSize += 32;

  const entropyBits = Math.round(passphrase.length * Math.log2(Math.max(2, charsetSize)));
  const hasLength = passphrase.length >= 10;
  const hasMixedCase = hasLower && hasUpper;
  const hasNumberOrSymbol = hasDigit || hasSymbol;

  let score: 0 | 1 | 2 | 3 | 4 = 1;
  if (entropyBits >= 85 && passphrase.length >= 14 && hasMixedCase && hasNumberOrSymbol) {
    score = 4;
  } else if (entropyBits >= 60 && hasLength) {
    score = 3;
  } else if (entropyBits >= 38 && passphrase.length >= 8) {
    score = 2;
  } else {
    score = 1;
  }

  const labelMap: Record<0 | 1 | 2 | 3 | 4, PassphraseStrengthResult['label']> = {
    0: 'Empty',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Vault-Grade',
  };

  return {
    score,
    label: labelMap[score],
    entropyBits,
    hasLength,
    hasMixedCase,
    hasNumberOrSymbol,
  };
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0 && !p.endsWith('.'));
  if (parts.length === 0) return 'AV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function computePolicyCoverageSummary(
  policies: ReleasePolicyRecord[],
  policyRules: PolicyItemRule[],
  totalVaultItems: number
): {
  activePolicies: number;
  escalatingPolicies: number;
  releasedPolicies: number;
  coveredItemCount: number;
  coveragePercent: number;
} {
  let activePolicies = 0;
  let escalatingPolicies = 0;
  let releasedPolicies = 0;

  for (const p of policies) {
    if (p.state === 'ACTIVE') activePolicies += 1;
    else if (p.state === 'RELEASED') releasedPolicies += 1;
    else escalatingPolicies += 1;
  }

  const coveredItemCount = new Set(policyRules.map((r) => r.vaultItemId)).size;
  const coveragePercent =
    totalVaultItems > 0 ? Math.min(100, Math.round((coveredItemCount / totalVaultItems) * 100)) : 0;

  return {
    activePolicies,
    escalatingPolicies,
    releasedPolicies,
    coveredItemCount,
    coveragePercent,
  };
}
