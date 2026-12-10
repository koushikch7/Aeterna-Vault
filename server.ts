import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { createJsonCompressionMiddleware, createRateLimiter } from './src/middleware/rateLimit.ts';
import { SECURITY_DEFAULTS } from './src/config/defaults.ts';
import { getVaultDataStore } from './src/db/adapter.ts';
import {
  MAX_ENCRYPTED_BLOB_BYTES,
  parsePaginationParams,
  parsePositiveIntEnv,
} from './src/db/scaleUtils.ts';
import {
  validateBase64Payload,
  validateBlobId,
  validateEncryptedVaultItem,
  validateEntityId,
  validateNomineeInput,
  validatePolicyInput,
  validateVaultStatePayload,
} from './src/db/vaultValidation.ts';
import {
  applyFirstTimeSetup,
  authorizeBootstrapRequest,
  createBootstrapSession,
  ensureAutoSealLock,
  getSetupEnvironmentStatus,
  isSetupLocked,
  sanitizeSetupError,
  testDatabaseConnection,
  validateSameOriginRequest,
  validateSetupPayload,
} from './src/server/firstTimeSetup.ts';
import type {
  AuditLogEntry,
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
  let store = getVaultDataStore();

  // Auto-seal existing configured installations on disk (.aeterna-setup.lock, mode 0600)
  ensureAutoSealLock(__dirname, process.env);

  // First-time setup bootstrap session lives strictly in RAM and ONLY when unconfigured
  const bootstrapSession = createBootstrapSession(isSetupLocked(__dirname, process.env));

  // Hide Express fingerprint & trust proxy headers for accurate rate limiting behind load balancers
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Global enterprise HTTP security headers (iframe-safe & Google Sign-In popup compatible)
  const isProd = process.env.NODE_ENV === 'production';
  const cspHeader = isProd
    ? [
        "default-src 'self'",
        "script-src 'self' https://apis.google.com https://www.gstatic.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https://*.googleusercontent.com",
        "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
        "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    : "object-src 'none'; base-uri 'self'; form-action 'self'";

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', cspHeader);
    if (req.secure || req.header('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Serve RFC 9116 security.txt directly in both development and production
  app.get('/.well-known/security.txt', (_req, res) => {
    res.type('text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(__dirname, 'public', '.well-known', 'security.txt'));
  });

  // Once setup is done, `/setup` must NEVER appear again — redirect immediately to `/`
  app.get(['/setup', '/setup/*'], (_req, res, next) => {
    if (isSetupLocked(__dirname, process.env)) {
      res.redirect(302, '/');
      return;
    }
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    next();
  });

  // Support encrypted binary document payloads up to 25MB (base64 encoded ~34MB)
  app.use(express.json({ limit: '50mb' }));

  // Intercept malformed JSON or oversized bodies before Express default HTML error handler
  app.use(
    (
      err: { type?: string; status?: number; statusCode?: number } | null,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!err) {
        next();
        return;
      }
      if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413) {
        res.status(413).json({ error: 'Request payload exceeds the size limit.' });
        return;
      }
      if (err.type === 'entity.parse.failed' || err.status === 400 || err.statusCode === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      next(err);
    }
  );

  // Industry-standard security & strict no-cache headers for zero-knowledge API endpoints
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Strict rate limit for first-time setup endpoints (protects bootstrap token against brute force)
  const setupRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
  });

  // Helper guard for all mutating /api/setup/* routes:
  // 1. Returns 404 Not Found once locked (hides setup API completely)
  // 2. Requires JSON Content-Type & Same-Origin Host match (blocks CSRF)
  // 3. Enforces 30-min token TTL + 5-failure global lockout
  const guardFirstTimeSetupMutation = (
    req: express.Request,
    res: express.Response
  ): boolean => {
    if (isSetupLocked(__dirname, process.env)) {
      res.status(404).json({ error: 'Not found.' });
      return false;
    }
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'Content-Type must be application/json.' });
      return false;
    }
    if (!validateSameOriginRequest(req.header('origin'), req.header('host'))) {
      res.status(403).json({ error: 'Cross-origin setup requests are forbidden.' });
      return false;
    }
    const provided = req.header('x-setup-token');
    const authCheck = authorizeBootstrapRequest(bootstrapSession, provided);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return false;
    }
    return true;
  };

  // Read-only minimal first-time setup status (returns ONLY `{ initialized: true }` once locked)
  app.get('/api/setup/status', setupRateLimiter, (_req, res) => {
    res.json(getSetupEnvironmentStatus(__dirname, process.env, bootstrapSession));
  });

  // Verify the server-console one-time bootstrap token (404 once locked)
  app.post('/api/setup/verify-token', setupRateLimiter, (req, res) => {
    if (!guardFirstTimeSetupMutation(req, res)) return;
    res.json({ ok: true });
  });

  // Live database handshake test during first-time setup (404 once locked)
  app.post('/api/setup/test-connection', setupRateLimiter, async (req, res) => {
    if (!guardFirstTimeSetupMutation(req, res)) return;
    const validation = validateSetupPayload(req.body);
    if (!validation.valid || !validation.config) {
      res.status(400).json({ error: validation.error });
      return;
    }
    try {
      const result = await testDatabaseConnection(validation.config);
      res.json(result);
    } catch (error) {
      res.status(400).json({
        error: sanitizeSetupError(error, 'Database connection failed. Verify host, port, TLS mode, and credentials.'),
      });
    }
  });

  // Complete first-time setup: write .env (0600), initialize schema + 26 indexes, write permanent lock (404 once locked)
  app.post('/api/setup/complete', setupRateLimiter, async (req, res) => {
    if (!guardFirstTimeSetupMutation(req, res)) return;
    const validation = validateSetupPayload(req.body);
    if (!validation.valid || !validation.config) {
      res.status(400).json({ error: validation.error });
      return;
    }
    try {
      const result = await applyFirstTimeSetup(__dirname, validation.config);
      // Immediately purge bootstrap token from RAM and bind live SQL store
      bootstrapSession.token = null;
      bootstrapSession.lockedOut = true;
      store = getVaultDataStore();
      res.json({
        ok: true,
        locked: true,
        dialect: result.connection.dialect,
        engineVersion: result.connection.engineVersion,
        tlsCipher: result.connection.tlsCipher,
        schemaApplied: result.schemaApplied,
      });
    } catch (error) {
      res.status(500).json({
        error: sanitizeSetupError(error, 'Initial installation failed. Check server logs for details.'),
      });
    }
  });

  // High-scale API protections: Gzip JSON compression + sliding-window burst rate limiting
  const apiRateLimitMax = parsePositiveIntEnv(
    process.env.API_RATE_LIMIT_PER_MIN,
    SECURITY_DEFAULTS.apiRateLimitPerMin,
    20,
    5000
  );
  app.use(
    '/api',
    createJsonCompressionMiddleware(SECURITY_DEFAULTS.jsonCompressionThresholdBytes),
    createRateLimiter({
      windowMs: SECURITY_DEFAULTS.apiRateLimitWindowMs,
      maxRequests: apiRateLimitMax,
    })
  );

  // Authenticated user profile sync
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      const name = typeof req.user!.name === 'string' ? req.user!.name : '';
      const row = await store.getOrCreateUser(uid, email, name);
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

  // Full encrypted vault state load (multi-device sync with bounded recent audit/notification window)
  app.get('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
      const state = await store.loadUserVaultState(uid, email, name);
      res.json(state);
    } catch (error) {
      console.error('Failed in GET /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to load encrypted vault state.' });
    }
  });

  // Full atomic differential encrypted vault state sync
  app.put('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      const check = validateVaultStatePayload(req.body);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      await store.syncUserVaultState(uid, email, req.body as VaultDatabaseState);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in PUT /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to save encrypted vault state.' });
    }
  });

  // Lightweight atomic heartbeat check-in (updates users.last_check_in_at + optional 1 audit row)
  app.post('/api/vault/checkin', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.local`;
      const body = (req.body ?? {}) as {
        checkInAtMs?: unknown;
        auditEntry?: Partial<AuditLogEntry>;
      };
      const checkInAtMs =
        typeof body.checkInAtMs === 'number' && Number.isFinite(body.checkInAtMs) && body.checkInAtMs > 0
          ? Math.floor(body.checkInAtMs)
          : Date.now();

      let validAudit: AuditLogEntry | undefined;
      if (body.auditEntry && typeof body.auditEntry === 'object') {
        const a = body.auditEntry;
        if (
          typeof a.id === 'string' &&
          a.id.trim() &&
          typeof a.actor === 'string' &&
          typeof a.actorRole === 'string' &&
          typeof a.action === 'string' &&
          typeof a.details === 'string' &&
          typeof a.integrityHash === 'string'
        ) {
          validAudit = {
            id: a.id.slice(0, 128),
            userId: typeof a.userId === 'string' && a.userId ? a.userId.slice(0, 128) : uid,
            actor: a.actor.slice(0, 255),
            actorRole: a.actorRole as AuditLogEntry['actorRole'],
            action: a.action.slice(0, 128),
            details: a.details.slice(0, 2000),
            timestamp:
              typeof a.timestamp === 'number' && Number.isFinite(a.timestamp)
                ? Math.floor(a.timestamp)
                : checkInAtMs,
            integrityHash: a.integrityHash.slice(0, 128),
          };
        }
      }

      const result = await store.recordQuickCheckIn(uid, email, checkInAtMs, validAudit);
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Failed in POST /api/vault/checkin:', error);
      res.status(500).json({ error: 'Unable to record heartbeat check-in.' });
    }
  });

  // Reset / wipe authenticated user's vault
  app.delete('/api/vault/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      await store.clearUserVault(req.user!.uid);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/state:', error);
      res.status(500).json({ error: 'Unable to clear vault data.' });
    }
  });

  // --- Granular Encrypted Vault Item CRUD (supports ?limit=&offset= pagination) ---
  app.get('/api/vault/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const hasPagination = req.query.limit !== undefined || req.query.offset !== undefined;
      const pagination = hasPagination
        ? parsePaginationParams(req.query as Record<string, unknown>)
        : undefined;
      const items = await store.listVaultItems(req.user!.uid, pagination);
      res.json({
        items,
        ...(pagination ? { pagination: { ...pagination, count: items.length } } : {}),
      });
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
      const saved = await store.upsertVaultItem(req.user!.uid, email, req.body as VaultItemRecord);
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
      const saved = await store.upsertVaultItem(req.user!.uid, email, payload as VaultItemRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/items/:id:', error);
      res.status(500).json({ error: 'Unable to update vault item.' });
    }
  });

  app.delete('/api/vault/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      if (!validateEntityId(id)) {
        res.status(400).json({ error: 'Invalid item identifier.' });
        return;
      }
      await store.deleteVaultItem(req.user!.uid, id);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/items/:id:', error);
      res.status(500).json({ error: 'Unable to delete vault item.' });
    }
  });

  // --- Encrypted Binary Document Blob CRUD (stored as compact LONGBLOB / BYTEA) ---
  app.get('/api/vault/blobs/:blobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const blobId = String(req.params.blobId);
      if (!validateBlobId(blobId)) {
        res.status(400).json({ error: 'Invalid blob identifier.' });
        return;
      }
      const blob = await store.getEncryptedBlob(req.user!.uid, blobId);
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
      if (typeof ciphertextB64 !== 'string' || !validateBase64Payload(ciphertextB64)) {
        res.status(400).json({ error: 'Invalid or missing Base64 ciphertextB64 payload.' });
        return;
      }
      const estimatedRawBytes = Math.ceil((ciphertextB64.length * 3) / 4);
      if (estimatedRawBytes > MAX_ENCRYPTED_BLOB_BYTES) {
        res.status(413).json({ error: 'Encrypted document exceeds the 25 MB per-file limit.' });
        return;
      }
      const email = req.user!.email || `${req.user!.uid}@users.local`;
      await store.putEncryptedBlob(
        req.user!.uid,
        email,
        blobId,
        ciphertextB64,
        typeof sizeBytes === 'number' && sizeBytes > 0 ? sizeBytes : estimatedRawBytes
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
      await store.deleteEncryptedBlobRecord(req.user!.uid, blobId);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/blobs/:blobId:', error);
      res.status(500).json({ error: 'Unable to delete encrypted document.' });
    }
  });

  // --- Granular Nominee CRUD ---
  app.get('/api/vault/nominees', requireAuth, async (req: AuthRequest, res) => {
    try {
      const hasPagination = req.query.limit !== undefined || req.query.offset !== undefined;
      const pagination = hasPagination
        ? parsePaginationParams(req.query as Record<string, unknown>)
        : undefined;
      const items = await store.listNominees(req.user!.uid, pagination);
      res.json({
        nominees: items,
        ...(pagination ? { pagination: { ...pagination, count: items.length } } : {}),
      });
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
      const saved = await store.upsertNominee(req.user!.uid, email, req.body as NomineeRecord);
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
      const saved = await store.upsertNominee(req.user!.uid, email, payload as NomineeRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/nominees/:id:', error);
      res.status(500).json({ error: 'Unable to update nominee.' });
    }
  });

  app.delete('/api/vault/nominees/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      if (!validateEntityId(id)) {
        res.status(400).json({ error: 'Invalid nominee identifier.' });
        return;
      }
      await store.deleteNominee(req.user!.uid, id);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/nominees/:id:', error);
      res.status(500).json({ error: 'Unable to delete nominee.' });
    }
  });

  // --- Granular Release Policy CRUD ---
  app.get('/api/vault/policies', requireAuth, async (req: AuthRequest, res) => {
    try {
      const hasPagination = req.query.limit !== undefined || req.query.offset !== undefined;
      const pagination = hasPagination
        ? parsePaginationParams(req.query as Record<string, unknown>)
        : undefined;
      const items = await store.listPolicies(req.user!.uid, pagination);
      res.json({
        policies: items,
        ...(pagination ? { pagination: { ...pagination, count: items.length } } : {}),
      });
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
      const saved = await store.upsertPolicy(req.user!.uid, email, req.body as ReleasePolicyRecord);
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
      const saved = await store.upsertPolicy(req.user!.uid, email, payload as ReleasePolicyRecord);
      res.json(saved);
    } catch (error) {
      console.error('Failed in PUT /api/vault/policies/:id:', error);
      res.status(500).json({ error: 'Unable to update release policy.' });
    }
  });

  app.delete('/api/vault/policies/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      if (!validateEntityId(id)) {
        res.status(400).json({ error: 'Invalid policy identifier.' });
        return;
      }
      await store.deletePolicy(req.user!.uid, id);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed in DELETE /api/vault/policies/:id:', error);
      res.status(500).json({ error: 'Unable to delete release policy.' });
    }
  });

  // --- Audit Trail Read (paginated, bounded to max 500/page) ---
  app.get('/api/vault/audit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const pagination = parsePaginationParams(req.query as Record<string, unknown>, 100, 500);
      const logs = await store.listAuditLogs(req.user!.uid, pagination);
      res.json({
        auditLogs: logs,
        pagination: { ...pagination, count: logs.length },
      });
    } catch (error) {
      console.error('Failed in GET /api/vault/audit:', error);
      res.status(500).json({ error: 'Unable to load audit logs.' });
    }
  });

  // Unknown API endpoints always return clean JSON 404 (never fall through to SPA HTML)
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Final redacted error handler so stack traces or server paths are never exposed
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error(`Unhandled server error on ${req.method} ${req.path}:`, err);
      if (res.headersSent) return;
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aeterna Vault server listening on http://0.0.0.0:${PORT}`);
    if (bootstrapSession.token) {
      console.log('');
      console.log('====================================================================');
      console.log(' Aeterna Vault — First-Time Interactive Setup Active (One-Time Only)');
      console.log(` Setup URL:   http://localhost:${PORT}/setup`);
      console.log(` Setup Token: ${bootstrapSession.token}`);
      console.log(' Expires in:  30 minutes (locks permanently after 5 failed attempts)');
      console.log('====================================================================');
      console.log('');
    }
  });

  // Graceful shutdown: stop accepting requests and drain SQL connection pool cleanly
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; draining HTTP server and SQL pool...`);
    server.close(async () => {
      try {
        await store.closePool();
      } catch (err) {
        console.error('Error closing SQL pool during shutdown:', err);
      }
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
