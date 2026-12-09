import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Edit3,
  Eye,
  FileText,
  KeyRound,
  Lock,
  MessageSquareLock,
  Plus,
  Search,
  ShieldCheck,
  StickyNote,
  Trash2,
} from 'lucide-react';
import type {
  DecryptedVaultItem,
  NomineeKeyShare,
  NomineeRecord,
  PolicyItemRule,
  ReleasePolicyRecord,
  VaultItemType,
} from '../../types/vault';
import { formatBytes, formatShortDate, getItemTypeLabel } from '../../utils/formatters';
import {
  computePolicyCoverageSummary,
  computeVaultOverviewMetrics,
} from '../../utils/visualMetrics';
import { EASE_OUT_EXPO, VaultCompositionInfographic } from '../visuals/VaultInfographics';

interface VaultDashboardProps {
  items: DecryptedVaultItem[];
  policies: ReleasePolicyRecord[];
  policyRules: PolicyItemRule[];
  nominees: NomineeRecord[];
  nomineeKeyShares: NomineeKeyShare[];
  onCreateItem: () => void;
  onInspectItem: (item: DecryptedVaultItem) => void;
  onEditItem: (item: DecryptedVaultItem) => void;
  onDeleteItem: (itemId: string) => void;
}

const FILTER_TABS: Array<{ id: 'ALL' | VaultItemType; label: string }> = [
  { id: 'ALL', label: 'All Records' },
  { id: 'SECRET', label: 'Secrets' },
  { id: 'NOTE', label: 'Private Notes' },
  { id: 'DOCUMENT', label: 'Legal Documents' },
  { id: 'CONFESSION', label: 'Confessions' },
];

export function VaultDashboard({
  items,
  policies,
  policyRules,
  nominees,
  nomineeKeyShares,
  onCreateItem,
  onInspectItem,
  onEditItem,
  onDeleteItem,
}: VaultDashboardProps) {
  const [activeFilter, setActiveFilter] = useState<'ALL' | VaultItemType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const overviewMetrics = useMemo(
    () => computeVaultOverviewMetrics(items, nomineeKeyShares, nominees),
    [items, nomineeKeyShares, nominees]
  );

  const policySummary = useMemo(
    () => computePolicyCoverageSummary(policies, policyRules, items.length),
    [policies, policyRules, items.length]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeFilter !== 'ALL' && item.record.type !== activeFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.payload.summary.toLowerCase().includes(q) ||
        item.payload.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [items, activeFilter, searchQuery]);

  const countForTab = (tabId: 'ALL' | VaultItemType): number => {
    if (tabId === 'ALL') return items.length;
    return overviewMetrics.categories.find((c) => c.type === tabId)?.count ?? 0;
  };

  const renderTypeMedallion = (type: VaultItemType) => {
    switch (type) {
      case 'SECRET':
        return (
          <div className="w-9 h-9 rounded-md border border-blue-200/80 bg-blue-50 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" />
          </div>
        );
      case 'NOTE':
        return (
          <div className="w-9 h-9 rounded-md border border-teal-200/80 bg-teal-50 flex items-center justify-center shrink-0">
            <StickyNote className="w-4 h-4 text-teal-700" aria-hidden="true" />
          </div>
        );
      case 'DOCUMENT':
        return (
          <div className="w-9 h-9 rounded-md border border-slate-200 bg-slate-100 flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4 text-slate-700" aria-hidden="true" />
          </div>
        );
      case 'CONFESSION':
        return (
          <div className="w-9 h-9 rounded-md border border-amber-200/80 bg-amber-50 flex items-center justify-center shrink-0">
            <MessageSquareLock className="w-4 h-4 text-amber-700" aria-hidden="true" />
          </div>
        );
    }
  };

  return (
    <div className="space-y-7">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Encrypted Vault
          </h1>
          <p className="text-sm text-slate-600">
            Client-side AES-256-GCM records decrypted only in browser memory while unlocked.
          </p>
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.985 }}
          onClick={onCreateItem}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          New Encrypted Item
        </motion.button>
      </div>

      {/* Live Cryptographic Custody & Composition Infographic */}
      <VaultCompositionInfographic
        metrics={overviewMetrics}
        activePoliciesCount={policySummary.activePolicies}
        escalatingPoliciesCount={policySummary.escalatingPolicies}
      />

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">Encrypted Records</p>
          <p className="text-2xl font-semibold text-slate-950 font-mono tabular-nums mt-1">
            {items.length}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Shamir Key Shares Armed</p>
          <p className="text-2xl font-semibold text-slate-950 font-mono tabular-nums mt-1">
            {nomineeKeyShares.length}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Linked Policy Rules</p>
          <p className="text-2xl font-semibold text-slate-950 font-mono tabular-nums mt-1">
            {policyRules.length}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Cipher Standard</p>
          <p className="text-sm font-semibold text-blue-700 font-mono mt-2.5 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            AES-256-GCM · 12B IV
          </p>
        </div>
      </div>

      {/* Filter Bar & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Filter vault records by type"
          className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200/80 rounded-md overflow-x-auto"
        >
          {FILTER_TABS.map((tab) => {
            const active = activeFilter === tab.id;
            const count = countForTab(tab.id);
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveFilter(tab.id)}
                className={`relative px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="vault-filter-tab"
                    transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                    className="absolute inset-0 bg-white rounded shadow-2xs border border-slate-200/80"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
                <span
                  className={`relative z-10 font-mono text-[11px] tabular-nums ${
                    active ? 'text-blue-700 font-semibold' : 'text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search decrypted titles or tags..."
            aria-label="Search vault items"
            className="w-full bg-white border border-slate-300 rounded-md pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
          />
        </div>
      </div>

      {/* Vault Record List */}
      {filteredItems.length === 0 ? (
        <div className="border border-slate-200 bg-slate-50/50 rounded-lg p-12 text-center space-y-3">
          <Lock className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            {items.length === 0 ? 'Your zero-knowledge vault is empty' : 'No matching vault records'}
          </h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            {items.length === 0
              ? 'Add your first secret, private note, legal PDF document, or confession. Each item receives a unique 256-bit AES-GCM Data Encryption Key.'
              : 'Adjust your category filter or search terms to inspect other encrypted records.'}
          </p>
          {items.length === 0 && (
            <button
              type="button"
              onClick={onCreateItem}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First Vault Item
            </button>
          )}
        </div>
      ) : (
        <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {filteredItems.map((item, idx) => {
            const linkedRules = policyRules.filter((r) => r.vaultItemId === item.record.id);
            const itemShares = nomineeKeyShares.filter((s) => s.vaultItemId === item.record.id);
            const linkedPolicyNames = linkedRules
              .map((r) => policies.find((p) => p.id === r.policyId)?.name)
              .filter(Boolean);

            return (
              <motion.div
                key={item.record.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.18,
                  delay: Math.min(idx * 0.02, 0.12),
                  ease: EASE_OUT_EXPO,
                }}
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  {renderTypeMedallion(item.record.type)}
                  <div className="min-w-0 space-y-1">
                    <button
                      type="button"
                      onClick={() => onInspectItem(item)}
                      className="text-left text-sm sm:text-base font-semibold text-slate-950 hover:text-blue-700 transition-colors truncate block max-w-full cursor-pointer"
                    >
                      {item.title}
                    </button>
                    <p className="text-xs text-slate-600 line-clamp-1">
                      {item.payload.summary || 'Client-side encrypted payload'}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {getItemTypeLabel(item.record.type)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Updated {formatShortDate(item.record.updatedAt)}
                      </span>
                      {item.record.fileMeta && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {item.record.fileMeta.fileName} ({formatBytes(item.record.fileMeta.sizeBytes)})
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-emerald-700 font-medium">
                        {itemShares.length > 0
                          ? `${itemShares[0].thresholdK}-of-${itemShares[0].totalShares} Shamir Armed`
                          : 'Owner-Only DEK'}
                      </span>
                      {linkedPolicyNames.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-xs text-slate-600">
                            {linkedPolicyNames.join(', ')}
                          </span>
                        </>
                      )}
                      {item.record.destroyedAfterRead && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-700 font-medium">Burned After Public Read</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-12 lg:pl-0">
                  <button
                    type="button"
                    onClick={() => onInspectItem(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Inspect &amp; Ciphertext
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditItem(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteItem(item.record.id)}
                    aria-label={`Delete ${item.title}`}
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
    </div>
  );
}
