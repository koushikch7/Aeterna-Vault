import type { NomineeStatus, PolicyState, RecipientMode, VaultItemType } from '../types/vault';

export function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatShortDate(ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(ms));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getItemTypeLabel(type: VaultItemType): string {
  switch (type) {
    case 'SECRET':
      return 'Secret';
    case 'NOTE':
      return 'Private Note';
    case 'DOCUMENT':
      return 'Legal Document';
    case 'CONFESSION':
      return 'Confession';
  }
}

export function getPolicyStateMeta(state: PolicyState): {
  label: string;
  textColorClass: string;
  surfaceClass: string;
} {
  switch (state) {
    case 'ACTIVE':
      return {
        label: 'Active · Armed',
        textColorClass: 'text-emerald-700',
        surfaceClass: 'border-emerald-200 bg-emerald-50',
      };
    case 'ALERT_1_SENT':
      return {
        label: 'Alert 1 of 3 Sent',
        textColorClass: 'text-amber-700',
        surfaceClass: 'border-amber-200 bg-amber-50',
      };
    case 'ALERT_2_SENT':
      return {
        label: 'Alert 2 of 3 Sent',
        textColorClass: 'text-amber-700',
        surfaceClass: 'border-amber-300 bg-amber-50',
      };
    case 'ALERT_3_SENT':
      return {
        label: 'Alert 3 Final Warning',
        textColorClass: 'text-red-700',
        surfaceClass: 'border-red-200 bg-red-50',
      };
    case 'NOMINEE_TRIGGERED':
      return {
        label: 'Alert 4 · Nominees Triggered',
        textColorClass: 'text-red-700',
        surfaceClass: 'border-red-300 bg-red-50',
      };
    case 'CLAIM_UNDER_REVIEW':
      return {
        label: 'Claim Under Quorum Review',
        textColorClass: 'text-amber-800',
        surfaceClass: 'border-amber-300 bg-amber-50',
      };
    case 'VETO_COOLING_WINDOW':
      return {
        label: 'Owner Veto Cooling Window',
        textColorClass: 'text-amber-800',
        surfaceClass: 'border-amber-300 bg-amber-50',
      };
    case 'RELEASED':
      return {
        label: 'Released · Legacy Unlocked',
        textColorClass: 'text-emerald-700',
        surfaceClass: 'border-emerald-200 bg-emerald-50',
      };
    case 'FROZEN_VETOED':
      return {
        label: 'Frozen by Owner Veto',
        textColorClass: 'text-slate-700',
        surfaceClass: 'border-slate-200 bg-slate-50',
      };
  }
}

export function getNomineeStatusMeta(status: NomineeStatus): {
  label: string;
  textColorClass: string;
} {
  switch (status) {
    case 'VERIFIED':
      return { label: 'Verified · Key Active', textColorClass: 'text-emerald-700' };
    case 'PENDING_KEY':
      return { label: 'Pending Key Setup', textColorClass: 'text-amber-700' };
    case 'UNREACHABLE':
      return { label: 'Unreachable · Action Needed', textColorClass: 'text-red-700' };
  }
}

export function getRecipientModeLabel(mode: RecipientMode): string {
  switch (mode) {
    case 'SPECIFIC_NOMINEES':
      return 'Specific Nominees';
    case 'ALL_NOMINEES':
      return 'All Policy Nominees';
    case 'EXTERNAL_RECIPIENTS':
      return 'External Email Dispatch';
    case 'PUBLIC_ONE_TIME_LINK':
      return 'One-Time Public Link';
  }
}
