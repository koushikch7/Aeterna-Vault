import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  FileText,
  KeyRound,
  MessageSquareLock,
  Plus,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DecryptedVaultItem,
  SecretField,
  VaultItemPayload,
  VaultItemType,
} from '../../types/vault';
import { formatBytes } from '../../utils/formatters';
import { EASE_OUT_EXPO } from '../visuals/VaultInfographics';

interface VaultItemModalProps {
  editingItem?: DecryptedVaultItem | null;
  onClose: () => void;
  onSave: (params: {
    id?: string;
    type: VaultItemType;
    title: string;
    payload: VaultItemPayload;
    file?: { fileName: string; mimeType: string; bytes: Uint8Array };
  }) => Promise<void>;
}

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25MB spec limit

const INPUT_CLASS =
  'w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors';

export function VaultItemModal({ editingItem, onClose, onSave }: VaultItemModalProps) {
  const [type, setType] = useState<VaultItemType>(editingItem?.record.type ?? 'SECRET');
  const [title, setTitle] = useState(editingItem?.title ?? '');
  const [summary, setSummary] = useState(editingItem?.payload.summary ?? '');
  const [tagsText, setTagsText] = useState(editingItem?.payload.tags.join(', ') ?? '');

  // SECRET fields
  const [secretFields, setSecretFields] = useState<SecretField[]>(
    editingItem?.payload.secretFields ?? [
      { id: 'sf_1', label: 'Username / Account ID', value: '', masked: false },
      { id: 'sf_2', label: 'Password / Recovery PIN', value: '', masked: true },
    ]
  );
  const [secretNotes, setSecretNotes] = useState(editingItem?.payload.secretNotes ?? '');

  // NOTE body
  const [markdownBody, setMarkdownBody] = useState(editingItem?.payload.markdownBody ?? '');

  // DOCUMENT file
  const [documentDescription, setDocumentDescription] = useState(
    editingItem?.payload.documentDescription ?? ''
  );
  const [uploadedFile, setUploadedFile] = useState<{
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
  } | null>(null);

  // CONFESSION fields
  const [confessionTitle, setConfessionTitle] = useState(
    editingItem?.payload.confessionTitle ?? ''
  );
  const [confessionBody, setConfessionBody] = useState(
    editingItem?.payload.confessionBody ?? ''
  );
  const [publicBroadcastDefault, setPublicBroadcastDefault] = useState(
    editingItem?.payload.publicBroadcastDefault ?? true
  );
  const [burnAfterReadDefault, setBurnAfterReadDefault] = useState(
    editingItem?.payload.burnAfterReadDefault ?? true
  );

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('Document exceeds the 25MB client-side encryption limit.');
      return;
    }
    const buf = await file.arrayBuffer();
    setUploadedFile({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      bytes: new Uint8Array(buf),
    });
  };

  const addSecretField = () => {
    setSecretFields((prev) => [
      ...prev,
      { id: `sf_${Date.now()}`, label: '', value: '', masked: true },
    ]);
  };

  const updateSecretField = (id: string, patch: Partial<SecretField>) => {
    setSecretFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const removeSecretField = (id: string) => {
    setSecretFields((prev) => prev.filter((f) => f.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('A vault record title is required.');
      return;
    }
    if (type === 'DOCUMENT' && !uploadedFile && !editingItem?.record.fileMeta) {
      setError('Please select a PDF, image, or legal document file to encrypt.');
      return;
    }
    if (type === 'CONFESSION' && !confessionBody.trim()) {
      setError('Enter the confession statement to encrypt.');
      return;
    }

    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const payload: VaultItemPayload = {
      summary: summary.trim(),
      tags,
      ...(type === 'SECRET'
        ? {
            secretFields: secretFields.filter((f) => f.label.trim() || f.value.trim()),
            secretNotes: secretNotes.trim(),
          }
        : {}),
      ...(type === 'NOTE' ? { markdownBody } : {}),
      ...(type === 'DOCUMENT' ? { documentDescription: documentDescription.trim() } : {}),
      ...(type === 'CONFESSION'
        ? {
            confessionTitle: confessionTitle.trim() || title.trim(),
            confessionBody,
            publicBroadcastDefault,
            burnAfterReadDefault,
          }
        : {}),
    };

    setSaving(true);
    try {
      await onSave({
        id: editingItem?.record.id,
        type,
        title: title.trim(),
        payload,
        file: uploadedFile ?? undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encryption failed.');
    } finally {
      setSaving(false);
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
      aria-labelledby="vault-item-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
        className="bg-white border border-slate-200 shadow-xl rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="vault-item-modal-title" className="text-base font-semibold text-slate-950">
              {editingItem ? 'Edit & Re-Encrypt Vault Item' : 'Create Encrypted Vault Item'}
            </h2>
            <p className="text-xs text-slate-500">
              A fresh 256-bit AES-GCM Data Encryption Key will encrypt this record before storage.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {/* Type selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">Record Category</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'SECRET', label: 'Secret', icon: KeyRound },
                  { id: 'NOTE', label: 'Private Note', icon: StickyNote },
                  { id: 'DOCUMENT', label: 'Document', icon: FileText },
                  { id: 'CONFESSION', label: 'Confession', icon: MessageSquareLock },
                ] as Array<{
                  id: VaultItemType;
                  label: string;
                  icon: React.ComponentType<{ className?: string }>;
                }>
              ).map((cat) => {
                const Icon = cat.icon;
                const active = type === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    disabled={Boolean(editingItem)}
                    onClick={() => setType(cat.id)}
                    className={`py-2.5 px-3 text-xs font-medium rounded-md border transition-colors cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 ${active ? 'text-blue-700' : 'text-slate-400'}`}
                      aria-hidden="true"
                    />
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="item-title" className="block text-xs font-medium text-slate-700">
                Title (Encrypted Client-Side)
              </label>
              <input
                id="item-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Safe Deposit Box #408-A"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="item-tags" className="block text-xs font-medium text-slate-700">
                Tags (comma-separated)
              </label>
              <input
                id="item-tags"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Estate, Legal, Critical"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="item-summary" className="block text-xs font-medium text-slate-700">
              Short Summary
            </label>
            <input
              id="item-summary"
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Brief encrypted description visible only when decrypted"
              className={INPUT_CLASS}
            />
          </div>

          {/* Type-specific editor */}
          {type === 'SECRET' && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  Structured Credential Fields
                </span>
                <button
                  type="button"
                  onClick={addSecretField}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Field
                </button>
              </div>
              <div className="space-y-2.5">
                {secretFields.map((field) => (
                  <div key={field.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={field.label}
                      onChange={(e) => updateSecretField(field.id, { label: e.target.value })}
                      placeholder="Label (e.g. PIN)"
                      aria-label="Field label"
                      className="col-span-4 bg-white border border-slate-300 rounded-md px-2.5 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                    />
                    <input
                      type="text"
                      value={field.value}
                      onChange={(e) => updateSecretField(field.id, { value: e.target.value })}
                      placeholder="Secret value"
                      aria-label="Field value"
                      className="col-span-5 bg-white border border-slate-300 rounded-md px-2.5 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                    />
                    <label className="col-span-2 flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={field.masked}
                        onChange={(e) => updateSecretField(field.id, { masked: e.target.checked })}
                        className="accent-slate-900"
                      />
                      Mask
                    </label>
                    <button
                      type="button"
                      onClick={() => removeSecretField(field.id)}
                      aria-label="Remove secret field"
                      className="col-span-1 p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5 pt-2">
                <label htmlFor="secret-notes" className="block text-xs font-medium text-slate-700">
                  Additional Recovery Notes
                </label>
                <textarea
                  id="secret-notes"
                  rows={3}
                  value={secretNotes}
                  onChange={(e) => setSecretNotes(e.target.value)}
                  placeholder="Optional instructions for executing recovery..."
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
          )}

          {type === 'NOTE' && (
            <div className="space-y-1.5 border-t border-slate-200 pt-4">
              <label htmlFor="note-body" className="block text-xs font-medium text-slate-700">
                Private Letter / Instructions (Markdown / Plaintext)
              </label>
              <textarea
                id="note-body"
                rows={7}
                value={markdownBody}
                onChange={(e) => setMarkdownBody(e.target.value)}
                placeholder="Write private instructions, family letters, or estate notes..."
                className="w-full bg-white border border-slate-300 rounded-md px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:border-blue-600"
              />
            </div>
          )}

          {type === 'DOCUMENT' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <div className="space-y-1.5">
                <label htmlFor="doc-upload" className="block text-xs font-medium text-slate-700">
                  Encrypted Binary File Upload (PDF, PNG, JPG — max 25MB)
                </label>
                <label
                  htmlFor="doc-upload"
                  className="flex flex-col items-center justify-center border border-dashed border-slate-300 hover:border-blue-600 rounded-md p-6 bg-slate-50 cursor-pointer transition-colors"
                >
                  <Upload className="w-5 h-5 text-slate-500 mb-2" aria-hidden="true" />
                  <span className="text-xs font-medium text-slate-900">
                    {uploadedFile
                      ? `${uploadedFile.fileName} (${formatBytes(uploadedFile.bytes.byteLength)})`
                      : editingItem?.record.fileMeta
                      ? `Current encrypted file: ${editingItem.record.fileMeta.fileName} — Click to replace`
                      : 'Select PDF or image to encrypt in-browser'}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1">
                    Encrypted with AES-256-GCM before persisting locally
                  </span>
                  <input
                    id="doc-upload"
                    type="file"
                    accept=".pdf,image/png,image/jpeg,image/webp,.txt"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="doc-desc" className="block text-xs font-medium text-slate-700">
                  Custody &amp; Handling Notes
                </label>
                <textarea
                  id="doc-desc"
                  rows={3}
                  value={documentDescription}
                  onChange={(e) => setDocumentDescription(e.target.value)}
                  placeholder="Describe where wet-ink originals are stored or legal filing instructions..."
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
          )}

          {type === 'CONFESSION' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <div className="space-y-1.5">
                <label htmlFor="confession-title" className="block text-xs font-medium text-slate-700">
                  Public / Recipient Statement Headline
                </label>
                <input
                  id="confession-title"
                  type="text"
                  value={confessionTitle}
                  onChange={(e) => setConfessionTitle(e.target.value)}
                  placeholder="Headline shown upon post-release reveal"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="confession-body" className="block text-xs font-medium text-slate-700">
                  Time-Capsule Statement
                </label>
                <textarea
                  id="confession-body"
                  rows={6}
                  value={confessionBody}
                  onChange={(e) => setConfessionBody(e.target.value)}
                  placeholder="Write your sealed confession or time-capsule message..."
                  className="w-full bg-white border border-slate-300 rounded-md px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={publicBroadcastDefault}
                    onChange={(e) => setPublicBroadcastDefault(e.target.checked)}
                    className="accent-slate-900"
                  />
                  Enable One-Time Public Broadcast option
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={burnAfterReadDefault}
                    onChange={(e) => setBurnAfterReadDefault(e.target.checked)}
                    className="accent-slate-900"
                  />
                  Destroy After First Read (Burn After Reading)
                </label>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Encrypting with AES-256-GCM...' : 'Encrypt & Save to Vault'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
