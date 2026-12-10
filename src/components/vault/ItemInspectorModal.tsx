import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Download, Eye, EyeOff, FileText, Lock, ShieldCheck, X } from 'lucide-react';
import { decryptBytesWithKey, unwrapDEK } from '../../crypto/vaultCrypto';
import { vaultRepository } from '../../store/repository';
import type { DecryptedVaultItem, NomineeKeyShare, NomineeRecord } from '../../types/vault';
import { formatBytes, formatDateTime, getItemTypeLabel } from '../../utils/formatters';
import { EASE_OUT_EXPO, ShamirKeySplitVisual } from '../visuals/VaultInfographics';

const SAFE_INLINE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const SAFE_INLINE_PREVIEW_MIMES = new Set(['application/pdf', ...SAFE_INLINE_IMAGE_MIMES]);

interface ItemInspectorModalProps {
  item: DecryptedVaultItem;
  masterVaultKeyBytes: Uint8Array;
  nomineeKeyShares: NomineeKeyShare[];
  nominees: NomineeRecord[];
  onClose: () => void;
}

export function ItemInspectorModal({
  item,
  masterVaultKeyBytes,
  nomineeKeyShares,
  nominees,
  onClose,
}: ItemInspectorModalProps) {
  const [viewMode, setViewMode] = useState<'decrypted' | 'ciphertext'>('decrypted');
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [decryptedDocUrl, setDecryptedDocUrl] = useState<string | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const itemShares = nomineeKeyShares.filter((s) => s.vaultItemId === item.record.id);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;

    async function decryptBinaryIfPresent() {
      const fileMeta = item.record.fileMeta;
      if (!fileMeta) return;
      setDocLoading(true);
      setDocError(null);
      try {
        const encryptedBytes = await vaultRepository.loadEncryptedBlob(fileMeta.blobId);
        if (!encryptedBytes) {
          throw new Error('Encrypted binary blob not found in IndexedDB.');
        }
        const dek = await unwrapDEK(
          item.record.wrappedDekB64,
          item.record.wrappedDekIvB64,
          masterVaultKeyBytes
        );
        const plainBytes = await decryptBytesWithKey(encryptedBytes, fileMeta.fileIvB64, dek);
        if (cancelled) return;
        const ab = new Uint8Array(plainBytes).buffer;
        const safeBlobType = SAFE_INLINE_PREVIEW_MIMES.has(fileMeta.mimeType)
          ? fileMeta.mimeType
          : 'application/octet-stream';
        const blob = new Blob([ab], { type: safeBlobType });
        activeUrl = URL.createObjectURL(blob);
        setDecryptedDocUrl(activeUrl);
      } catch (err) {
        if (!cancelled) {
          setDocError(err instanceof Error ? err.message : 'Failed to decrypt attached binary.');
        }
      } finally {
        if (!cancelled) setDocLoading(false);
      }
    }

    decryptBinaryIfPresent();

    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [item, masterVaultKeyBytes]);

  const copyValue = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard permission errors in headless browser
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
        className="bg-white border border-slate-200 shadow-xl rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-blue-700">
              {getItemTypeLabel(item.record.type)} · Updated {formatDateTime(item.record.updatedAt)}
            </p>
            <h2 id="inspector-modal-title" className="text-lg font-semibold text-slate-950 truncate">
              {item.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Toggle: Decrypted Content vs Zero-Knowledge Proof */}
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Inspect decrypted content or raw ciphertext"
            className="flex items-center gap-1 p-1 bg-slate-200/70 border border-slate-200 rounded-md"
          >
            <button
              role="tab"
              type="button"
              aria-selected={viewMode === 'decrypted'}
              onClick={() => setViewMode('decrypted')}
              className={`relative px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === 'decrypted' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {viewMode === 'decrypted' && (
                <motion.span
                  layoutId="inspector-view-tab"
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  className="absolute inset-0 bg-white border border-slate-200/80 shadow-2xs rounded"
                />
              )}
              <span className="relative z-10">Decrypted Content</span>
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={viewMode === 'ciphertext'}
              onClick={() => setViewMode('ciphertext')}
              className={`relative px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap transition-colors ${
                viewMode === 'ciphertext' ? 'text-blue-800' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {viewMode === 'ciphertext' && (
                <motion.span
                  layoutId="inspector-view-tab"
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  className="absolute inset-0 bg-white border border-blue-200 shadow-2xs rounded"
                />
              )}
              <span className="relative z-10">Zero-Knowledge Proof (Raw Ciphertext)</span>
            </button>
          </div>

          <span className="text-xs text-slate-600 font-mono">
            {itemShares.length > 0
              ? `Shamir ${itemShares[0].thresholdK}-of-${itemShares[0].totalShares} distributed`
              : 'Not linked to a policy yet'}
          </span>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-6 space-y-6">
          {viewMode === 'decrypted' ? (
            <>
              {item.payload.summary && (
                <p className="text-sm text-slate-600 leading-relaxed">{item.payload.summary}</p>
              )}

              {item.record.type === 'SECRET' && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-slate-700">Encrypted Credentials</h3>
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-slate-50/50">
                    {(item.payload.secretFields ?? []).map((field) => {
                      const isRevealed = !field.masked || revealedFields[field.id];
                      return (
                        <div
                          key={field.id}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-slate-500">{field.label}</p>
                            <p className="text-sm font-mono text-slate-900 break-all mt-0.5">
                              {isRevealed ? field.value : '••••••••••••••••'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {field.masked && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedFields((prev) => ({
                                    ...prev,
                                    [field.id]: !prev[field.id],
                                  }))
                                }
                                aria-label={isRevealed ? `Hide ${field.label}` : `Reveal ${field.label}`}
                                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                              >
                                {isRevealed ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyValue(field.id, field.value)}
                              aria-label={`Copy ${field.label}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-300 bg-white text-slate-700 hover:border-blue-600 hover:text-blue-700 cursor-pointer"
                            >
                              {copiedId === field.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {item.payload.secretNotes && (
                    <div className="pt-2">
                      <h4 className="text-xs font-semibold text-slate-700 mb-1">Recovery Notes</h4>
                      <p className="text-sm text-slate-600 whitespace-pre-wrap leading-relaxed">
                        {item.payload.secretNotes}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {item.record.type === 'NOTE' && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-5">
                  <pre className="text-sm text-slate-800 whitespace-pre-wrap font-[var(--font-sans)] leading-relaxed">
                    {item.payload.markdownBody}
                  </pre>
                </div>
              )}

              {item.record.type === 'DOCUMENT' && (
                <div className="space-y-4">
                  {item.payload.documentDescription && (
                    <p className="text-sm text-slate-600">{item.payload.documentDescription}</p>
                  )}
                  {item.record.fileMeta && (
                    <div className="border border-slate-200 bg-slate-50 rounded-md p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-5 h-5 text-slate-700 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-950 truncate">
                              {item.record.fileMeta.fileName}
                            </p>
                            <p className="text-xs text-slate-500 font-mono tabular-nums">
                              {item.record.fileMeta.mimeType} · {formatBytes(item.record.fileMeta.sizeBytes)} · SHA-256 {item.record.fileMeta.sha256Hex.slice(0, 16)}…
                            </p>
                          </div>
                        </div>
                        {decryptedDocUrl && (
                          <a
                            href={decryptedDocUrl}
                            download={item.record.fileMeta.fileName}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download Decrypted File
                          </a>
                        )}
                      </div>

                      {docLoading && (
                        <p className="text-xs text-slate-500 font-mono">
                          Decrypting binary blob from local storage...
                        </p>
                      )}
                      {docError && <p className="text-xs text-red-700">{docError}</p>}

                      {decryptedDocUrl && item.record.fileMeta.mimeType === 'application/pdf' && (
                        <iframe
                          src={decryptedDocUrl}
                          title={`Decrypted preview of ${item.record.fileMeta.fileName}`}
                          className="w-full h-80 rounded border border-slate-200 bg-white"
                        />
                      )}
                      {decryptedDocUrl && SAFE_INLINE_IMAGE_MIMES.has(item.record.fileMeta.mimeType) && (
                        <img
                          src={decryptedDocUrl}
                          alt={item.record.fileMeta.fileName}
                          className="max-h-80 rounded border border-slate-200 mx-auto object-contain bg-white"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {item.record.type === 'CONFESSION' && (
                <div className="space-y-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-5 space-y-3">
                    <h3 className="text-base font-semibold text-slate-950">
                      {item.payload.confessionTitle || item.title}
                    </h3>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {item.payload.confessionBody}
                    </p>
                  </div>
                  <p className="text-xs text-slate-500">
                    Default Broadcast: {item.payload.publicBroadcastDefault ? 'One-Time Public Link' : 'Private Custodian Only'} · Burn After Read: {item.payload.burnAfterReadDefault ? 'Enabled' : 'Disabled'}
                  </p>
                </div>
              )}
            </>
          ) : (
            /* Zero-Knowledge Proof Inspector */
            <div className="space-y-5">
              <div className="flex items-start gap-3 p-4 rounded-md border border-emerald-200 bg-emerald-50">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-emerald-900">
                    Verified Zero-Knowledge Storage Record
                  </p>
                  <p className="text-emerald-800 leading-relaxed">
                    Below is the exact opaque database record persisted locally. Neither the title, tags, body, nor attached file exists in plaintext anywhere on disk or on a server.
                  </p>
                </div>
              </div>

              <ShamirKeySplitVisual shares={itemShares} nominees={nominees} />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1">
                  <p className="text-slate-500">Title AES-256-GCM IV (12 bytes)</p>
                  <p className="font-mono text-slate-900 break-all">{item.record.titleIvB64}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1">
                  <p className="text-slate-500">Title Auth Tag (128-bit GCM)</p>
                  <p className="font-mono text-blue-700 break-all">{item.record.titleAuthTagB64}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1">
                  <p className="text-slate-500">Payload AES-256-GCM IV (12 bytes)</p>
                  <p className="font-mono text-slate-900 break-all">{item.record.payloadIvB64}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1">
                  <p className="text-slate-500">Payload Auth Tag (128-bit GCM)</p>
                  <p className="font-mono text-blue-700 break-all">{item.record.payloadAuthTagB64}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-600">Encrypted Title Ciphertext (Base64)</p>
                <pre className="bg-slate-50 border border-slate-200 rounded-md p-3 text-[11px] font-mono text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                  {item.record.encryptedTitleB64}
                </pre>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-600">Encrypted Payload Ciphertext (Base64)</p>
                <pre className="bg-slate-50 border border-slate-200 rounded-md p-3 text-[11px] font-mono text-slate-800 max-h-40 overflow-y-auto whitespace-pre-wrap break-all">
                  {item.record.encryptedPayloadB64}
                </pre>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-600">
                  Owner-Wrapped 256-bit DEK (Encrypted with Master Vault Key)
                </p>
                <pre className="bg-slate-50 border border-slate-200 rounded-md p-3 text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-all">
                  {`IV: ${item.record.wrappedDekIvB64}\nWrapped DEK: ${item.record.wrappedDekB64}`}
                </pre>
              </div>

              {itemShares.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-700">
                    RSA-OAEP Wrapped Shamir Key Shares ({itemShares.length} shares · Threshold K={itemShares[0].thresholdK})
                  </p>
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-slate-50">
                    {itemShares.map((s) => {
                      const nom = nominees.find((n) => n.id === s.nomineeId);
                      return (
                        <div key={s.id} className="p-3 space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-900 font-medium">
                              Share #{s.shareIndex} · {nom?.name ?? s.nomineeId}
                            </span>
                            <span className="font-mono text-slate-500">RSA-OAEP 2048-bit</span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {s.encryptedShareHex}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-500 rounded-b-lg">
          <span className="flex items-center gap-1.5 font-mono">
            <Lock className="w-3.5 h-3.5 text-slate-600" />
            Item ID: {item.record.id}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer font-medium"
          >
            Close
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
