import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';

/**
 * Aeterna Vault — Production Express REST API Adapter (`server/routes.ts`)
 * Mirrors the client `StorageAdapter` contract for seamless Cloud Run + Cloud SQL deployment.
 *
 * Security Invariants:
 *  - Zero-knowledge boundary: rejects any plaintext payload keys; persists only AES-256-GCM
 *    ciphertexts, IVs, auth tags, wrapped DEKs, public keys, and RSA-OAEP encrypted Shamir shares.
 *  - Parameterized SQL queries exclusively ($1, $2, ...); zero string interpolation.
 *  - Server-verified Bearer token authentication with resource ownership checks (`user_id = $2`).
 */

export interface SqlExecutor {
  query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[] }>;
}

interface AuthenticatedRequest extends Request {
  authUserId?: string;
}

const SESSION_SIGNING_SECRET =
  process.env.AETERNA_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function signSessionToken(userId: string, ttlSeconds = 3600): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + ttlSeconds })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed.sub;
  } catch {
    return null;
  }
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Bearer authentication token.' });
    return;
  }
  const userId = verifySessionToken(header.slice(7).trim());
  if (!userId) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  req.authUserId = userId;
  next();
}

const VALID_ITEM_TYPES = new Set(['SECRET', 'NOTE', 'DOCUMENT', 'CONFESSION']);

export function createAeternaApiRouter(db: SqlExecutor): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));

  // Health check
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', zeroKnowledgeEnforced: true });
  });

  // Fetch all encrypted vault items owned by authenticated user
  router.get('/vault/items', requireAuth, async (req: AuthenticatedRequest, res) => {
    const result = await db.query(
      `SELECT id, user_id, type, encrypted_title_b64, title_iv_b64, title_auth_tag_b64,
              encrypted_payload_b64, payload_iv_b64, payload_auth_tag_b64,
              wrapped_dek_b64, wrapped_dek_iv_b64, file_name, file_mime_type,
              file_size_bytes, file_iv_b64, file_auth_tag_b64, file_sha256_hex,
              destroyed_after_read, created_at, updated_at
       FROM vault_items
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [req.authUserId]
    );
    res.json({ items: result.rows });
  });

  // Upsert client-side encrypted vault item (rejects plaintext fields)
  router.post('/vault/items', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    if ('plaintext' in body || 'title' in body || 'password' in body) {
      res.status(400).json({
        error: 'Zero-knowledge policy violation: plaintext fields are prohibited on this endpoint.',
      });
      return;
    }

    const {
      id,
      type,
      encryptedTitleB64,
      titleIvB64,
      titleAuthTagB64,
      encryptedPayloadB64,
      payloadIvB64,
      payloadAuthTagB64,
      wrappedDekB64,
      wrappedDekIvB64,
    } = body;

    if (
      typeof id !== 'string' ||
      typeof type !== 'string' ||
      !VALID_ITEM_TYPES.has(type) ||
      typeof encryptedTitleB64 !== 'string' ||
      typeof titleIvB64 !== 'string' ||
      typeof titleAuthTagB64 !== 'string' ||
      typeof encryptedPayloadB64 !== 'string' ||
      typeof payloadIvB64 !== 'string' ||
      typeof payloadAuthTagB64 !== 'string' ||
      typeof wrappedDekB64 !== 'string' ||
      typeof wrappedDekIvB64 !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid or incomplete encrypted vault item payload.' });
      return;
    }

    const now = Date.now();
    await db.query(
      `INSERT INTO vault_items (
         id, user_id, type, encrypted_title_b64, title_iv_b64, title_auth_tag_b64,
         encrypted_payload_b64, payload_iv_b64, payload_auth_tag_b64,
         wrapped_dek_b64, wrapped_dek_iv_b64, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET
         encrypted_title_b64 = EXCLUDED.encrypted_title_b64,
         title_iv_b64 = EXCLUDED.title_iv_b64,
         title_auth_tag_b64 = EXCLUDED.title_auth_tag_b64,
         encrypted_payload_b64 = EXCLUDED.encrypted_payload_b64,
         payload_iv_b64 = EXCLUDED.payload_iv_b64,
         payload_auth_tag_b64 = EXCLUDED.payload_auth_tag_b64,
         wrapped_dek_b64 = EXCLUDED.wrapped_dek_b64,
         wrapped_dek_iv_b64 = EXCLUDED.wrapped_dek_iv_b64,
         updated_at = EXCLUDED.updated_at
       WHERE vault_items.user_id = $2`,
      [
        id,
        req.authUserId,
        type,
        encryptedTitleB64,
        titleIvB64,
        titleAuthTagB64,
        encryptedPayloadB64,
        payloadIvB64,
        payloadAuthTagB64,
        wrappedDekB64,
        wrappedDekIvB64,
        now,
        now,
      ]
    );
    res.status(201).json({ id, savedAt: now });
  });

  // Delete vault item scoped strictly to owner
  router.delete('/vault/items/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    await db.query(`DELETE FROM vault_items WHERE id = $1 AND user_id = $2`, [
      req.params.id,
      req.authUserId,
    ]);
    res.status(204).end();
  });

  // Owner Check-In & Emergency Veto Override
  router.post('/owner/veto-checkin', requireAuth, async (req: AuthenticatedRequest, res) => {
    const now = Date.now();
    await db.query(
      `UPDATE users SET last_check_in_at = $1, status = 'ACTIVE' WHERE id = $2`,
      [now, req.authUserId]
    );
    await db.query(
      `UPDATE release_policies
       SET state = 'ACTIVE', state_changed_at = $1, alerts_sent_count = 0, updated_at = $1
       WHERE user_id = $2 AND state <> 'RELEASED'`,
      [now, req.authUserId]
    );
    await db.query(
      `UPDATE claim_submissions
       SET status = 'VETOED_REVOKED', veto_ends_at = NULL, updated_at = $1
       WHERE policy_id IN (SELECT id FROM release_policies WHERE user_id = $2)
         AND status IN ('PENDING_QUORUM', 'VETO_COOLING')`,
      [now, req.authUserId]
    );
    res.json({ status: 'ACTIVE', checkedInAt: now });
  });

  // Store RSA-OAEP encrypted Shamir shares for a policy owned by the authenticated user
  router.post('/policies/:policyId/shares', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { shares } = req.body as {
      shares?: Array<{
        id: string;
        vaultItemId: string;
        nomineeId: string;
        shareIndex: number;
        totalShares: number;
        thresholdK: number;
        encryptedShareHex: string;
      }>;
    };
    if (!Array.isArray(shares)) {
      res.status(400).json({ error: 'shares array is required.' });
      return;
    }

    // Ownership check on target policy
    const owned = await db.query(
      `SELECT id FROM release_policies WHERE id = $1 AND user_id = $2`,
      [req.params.policyId, req.authUserId]
    );
    if (owned.rows.length === 0) {
      res.status(403).json({ error: 'Policy not found or unauthorized.' });
      return;
    }

    const now = Date.now();
    await db.query(`DELETE FROM nominee_key_shares WHERE policy_id = $1`, [req.params.policyId]);
    for (const s of shares) {
      await db.query(
        `INSERT INTO nominee_key_shares (
           id, policy_id, vault_item_id, nominee_id, share_index,
           total_shares, threshold_k, encrypted_share_hex, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          s.id,
          req.params.policyId,
          s.vaultItemId,
          s.nomineeId,
          s.shareIndex,
          s.totalShares,
          s.thresholdK,
          s.encryptedShareHex,
          now,
        ]
      );
    }

    res.status(201).json({ policyId: req.params.policyId, storedShares: shares.length });
  });

  // Append-only Audit Trail read
  router.get('/audit', requireAuth, async (req: AuthenticatedRequest, res) => {
    const result = await db.query(
      `SELECT id, actor, actor_role, action, details, timestamp, integrity_hash
       FROM audit_logs
       WHERE user_id = $1
       ORDER BY timestamp DESC
       LIMIT 200`,
      [req.authUserId]
    );
    res.json({ logs: result.rows });
  });

  return router;
}
