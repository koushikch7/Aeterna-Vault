import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  clearUserVault,
  deleteEncryptedBlobRecord,
  deleteNominee,
  deletePolicy,
  deleteVaultItem,
  getEncryptedBlob,
  getOrCreateUser,
  listAuditLogs,
  listNominees,
  listPolicies,
  listVaultItems,
  loadUserVaultState,
  putEncryptedBlob,
  syncUserVaultState,
  upsertNominee,
  upsertPolicy,
  upsertVaultItem,
} from './src/db/vaultStore.ts';
import {
  validateBlobId,
  validateEncryptedVaultItem,
  validateNomineeInput,
  validatePolicyInput,
  validateVaultStatePayload,
} from './src/db/vaultValidation.ts';
import type {
  NomineeRecord,
  ReleasePolicyRecord,
  VaultDatabaseState,
  VaultItemRecord,
} from './src/types/vault.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Support encrypted binary document payloads up to 25MB (base64 encoded ~34MB)
  app.use(express.json({ limit: '50mb' }));

  // Authenticated user profile sync
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      const name = typeof req.user!.name === 'string' ? req.user!.name : '';
      const row = await getOrCreateUser(uid, email, name);
      res.json({
        uid: row.uid,
        email: row.email,
        fullName: row.fullName,
        vaultInitialized: row.vaultInitialized,
      });
    } catch (error) {
      console.error('Failed in GET /api/auth/me:', error);
      res.status(500).json({ error: 'Unable to load account profile.' });
    }
  });

  // Full encrypted vault state load (multi-device sync)
  app.get('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const state = await loadUserVaultState(uid, email, name);
      res.json(state);
    } catch (error) {
      console.error('Failed in GET /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to load encrypted vault state.' });
    }
  });

  // Full atomic encrypted vault state sync
  app.put('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      const check = validateVaultStatePayload(req.body);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      await syncUserVaultState(uid, email, req.body as VaultDatabaseState);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in PUT /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to save encrypted vault state.' });
    }
  });

  // Reset / wipe authenticated user's vault
  app.delete('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      await clearUserVault(req.user!.uid);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to clear vault data.' });
    }
  });

  // --- Granular Encrypted Vault Item CRUD ---
  app.get('/api/vault/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await listVaultItems(req.user!.uid);
      res.json({ items });
    } catch (error) {
      console.error('Failed in GET /api/vault/items:', error);
      res.status(500).json({ error: 'Unable to list vault items.' });
    }
  });

  app.post('/api/vault/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const check = validateEncryptedVaultItem(req.body);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertVaultItem(req.user!.uid, email, req.body as VaultItemRecord);
      res.status(201).json(saved);
    } catch (error) {
      console.error('Failed in POST /api/vault/items:', error);
      res.status(500).json({ error: 'Unable to create vault item.' });
    }
  });

  app.put('/api/vault/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const payload = { ...(req.body as Record<string, unknown>), id: req.params.id };
      const check = validateEncryptedVaultItem(payload);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertVaultItem(req.user!.uid, email, payload as VaultItemRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/items/:id:', error);
      res.status(500).json({ error: 'Unable to update vault item.' });
    }
  });

  app.delete('/api/vault/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteVaultItem(req.user!.uid, String(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/items/:id:', error);
      res.status(500).json({ error: 'Unable to delete vault item.' });
    }
  });

  // --- Encrypted Binary Document Blob CRUD ---
  app.get('/api/vault/blobs/:blobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const blobId = String(req.params.blobId);
      if (!validateBlobId(blobId)) {
        res.status(400).json({ error: 'Invalid blob identifier.' });
        return;
      }
      const blob = await getEncryptedBlob(req.user!.uid, blobId);
      if (!blob) {
        res.status(404).json({ error: 'Encrypted blob not found.' });
        return;
      }
      res.json(blob);
    } catch (error) {
      console.error('Failed in GET /api/vault/blobs/:blobId:', error);
      res.status(500).json({ error: 'Unable to load encrypted document.' });
    }
  });

  app.put('/api/vault/blobs/:blobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const blobId = String(req.params.blobId);
      if (!validateBlobId(blobId)) {
        res.status(400).json({ error: 'Invalid blob identifier.' });
        return;
      }
      const { ciphertextB64, sizeBytes } = req.body as {
        ciphertextB64?: string;
        sizeBytes?: number;
      };
      if (typeof ciphertextB64 !== 'string' || !ciphertextB64.length) {
        res.status(400).json({ error: 'Missing ciphertextB64 payload.' });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      await putEncryptedBlob(
        req.user!.uid,
        email,
        blobId,
        ciphertextB64,
        typeof sizeBytes === 'number' ? sizeBytes : ciphertextB64.length
      );
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in PUT /api/vault/blobs/:blobId:', error);
      res.status(500).json({ error: 'Unable to store encrypted document.' });
    }
  });

  app.delete('/api/vault/blobs/:blobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const blobId = String(req.params.blobId);
      if (!validateBlobId(blobId)) {
        res.status(400).json({ error: 'Invalid blob identifier.' });
        return;
      }
      await deleteEncryptedBlobRecord(req.user!.uid, blobId);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/blobs/:blobId:', error);
      res.status(500).json({ error: 'Unable to delete encrypted document.' });
    }
  });

  // --- Granular Nominee CRUD ---
  app.get('/api/vault/nominees', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await listNominees(req.user!.uid);
      res.json({ nominees: items });
    } catch (error) {
      console.error('Failed in GET /api/vault/nominees:', error);
      res.status(500).json({ error: 'Unable to list nominees.' });
    }
  });

  app.post('/api/vault/nominees', requireAuth, async (req: AuthRequest, res) => {
    try {
      const check = validateNomineeInput(req.body);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertNominee(req.user!.uid, email, req.body as NomineeRecord);
      res.status(201).json(saved);
    } catch (error) {
      console.error('Failed in POST /api/vault/nominees:', error);
      res.status(500).json({ error: 'Unable to save nominee.' });
    }
  });

  app.put('/api/vault/nominees/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const payload = { ...(req.body as Record<string, unknown>), id: req.params.id };
      const check = validateNomineeInput(payload);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertNominee(req.user!.uid, email, payload as NomineeRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/nominees/:id:', error);
      res.status(500).json({ error: 'Unable to update nominee.' });
    }
  });

  app.delete('/api/vault/nominees/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteNominee(req.user!.uid, String(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/nominees/:id:', error);
      res.status(500).json({ error: 'Unable to delete nominee.' });
    }
  });

  // --- Granular Release Policy CRUD ---
  app.get('/api/vault/policies', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await listPolicies(req.user!.uid);
      res.json({ policies: items });
    } catch (error) {
      console.error('Failed in GET /api/vault/policies:', error);
      res.status(500).json({ error: 'Unable to list release policies.' });
    }
  });

  app.post('/api/vault/policies', requireAuth, async (req: AuthRequest, res) => {
    try {
      const check = validatePolicyInput(req.body);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertPolicy(req.user!.uid, email, req.body as ReleasePolicyRecord);
      res.status(201).json(saved);
    } catch (error) {
      console.error('Failed in POST /api/vault/policies:', error);
      res.status(500).json({ error: 'Unable to save release policy.' });
    }
  });

  app.put('/api/vault/policies/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const payload = { ...(req.body as Record<string, unknown>), id: req.params.id };
      const check = validatePolicyInput(payload);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      const saved = await upsertPolicy(req.user!.uid, email, payload as ReleasePolicyRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/policies/:id:', error);
      res.status(500).json({ error: 'Unable to update release policy.' });
    }
  });

  app.delete('/api/vault/policies/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deletePolicy(req.user!.uid, String(req.params.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/policies/:id:', error);
      res.status(500).json({ error: 'Unable to delete release policy.' });
    }
  });

  // --- Audit Trail Read ---
  app.get('/api/vault/audit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const logs = await listAuditLogs(req.user!.uid);
      res.json({ auditLogs: logs });
    } catch (error) {
      console.error('Failed in GET /api/vault/audit:', error);
      res.status(500).json({ error: 'Unable to load audit logs.' });
    }
  });

  // Mount Vite middleware in development or static dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aeterna Vault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
