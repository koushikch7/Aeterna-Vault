# REST API Reference

All backend endpoints are served by `server.ts` under `/api/*` and require a valid Firebase Auth ID token.

---

## Authentication, Compression & Rate Limiting

Include the authenticated user's Firebase ID token in the `Authorization` header on every request:

```http
Authorization: Bearer <firebase-id-token>
Content-Type: application/json
Accept-Encoding: gzip
```

- **Authentication:** Missing, invalid, or expired tokens receive `401 Unauthorized`. All queries are strictly isolated to `req.user.uid`.
- **Security & No-Cache Headers:** All `/api/*` responses enforce `Cache-Control: no-store, no-cache, must-revalidate, private`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`, with `X-Powered-By` disabled.
- **Gzip Compression:** JSON responses larger than `1 KB` are automatically Gzip-compressed when `Accept-Encoding: gzip` is present (`Content-Encoding: gzip`, `Vary: Accept-Encoding`).
- **Rate Limiting:** A sliding-window rate limiter (`API_RATE_LIMIT_PER_MIN`, default `180 req/min` per client IP) protects SQL connection pools from burst traffic and returns `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers (`429 Too Many Requests` with `Retry-After` if exceeded).

---

## First-Time Installation Endpoints (Strict One-Time Only)

These endpoints power the first-time interactive setup wizard (`/setup`) and enforce a dedicated `15 req/min` rate limit, same-origin CSRF validation (`Origin` vs `Host`), `Content-Type: application/json`, a **30-minute token TTL**, a **5-failure global lockout** (`423 Locked`), and cloud IMDS SSRF blocking.

Once `.env` is configured or `.aeterna-setup.lock` exists (auto-sealed on boot):
- `GET /setup` and `GET /setup/*` immediately return `302 Found -> /`.
- `GET /api/setup/status` returns strictly `{ "initialized": true }` (zero Node/Firebase/version fingerprinting).
- `POST /api/setup/verify-token`, `POST /api/setup/test-connection`, and `POST /api/setup/complete` permanently return `404 Not Found`.

### `GET /api/setup/status`
Returns `{ "initialized": true }` once configured, or minimal unconfigured preflight readiness metadata before initial setup. Never returns credentials, hostnames, or tokens.

### `POST /api/setup/verify-token`
Active only before initial setup (`404` once sealed). Verifies `X-Setup-Token` via timing-safe SHA-256 comparison with 30-minute expiry and 5-failure global lockout.

### `POST /api/setup/test-connection`
Active only before initial setup (`404` once sealed). Validates inputs (blocking cloud metadata SSRF hosts and CA path traversal), runs a short-lived TLS DB handshake, and returns sanitized status without leaking raw driver strings.

### `POST /api/setup/complete`
Active only before initial setup (`404` once sealed). Verifies DB connectivity, writes `.env` atomically (`0600`), initializes all 11 tables + 26 composite indexes, writes `.aeterna-setup.lock` (`0600`, SHA-256 sealed), purges the bootstrap token from RAM, hot-binds the active SQL data store, and permanently seals the web installer.

---

## Account & Heartbeat Endpoints

### `GET /api/auth/me`
Synchronizes the authenticated user into the `users` table (via atomic upsert) and returns account metadata.

**Response `200 OK`:**
```json
{
  "uid": "firebase-uid-123",
  "email": "owner@example.com",
  "fullName": "Elena Vance",
  "vaultInitialized": true
}
```

### `POST /api/vault/checkin`
Ultra-lightweight atomic heartbeat check-in optimized for 100,000+ daily logins. Updates `users.last_check_in_at`, sets `status = 'ACTIVE'`, increments `sync_version`, and optionally appends one immutable SHA-256 audit entry without transmitting or rewriting full vault state.

**Request Body (all fields optional):**
```json
{
  "checkInAtMs": 1765317400000,
  "auditEntry": {
    "id": "aud_1765317400000_x1",
    "actor": "Elena Vance",
    "actorRole": "OWNER",
    "action": "OWNER_LOGIN_AUTO_CHECK_IN",
    "details": "Automatic owner check-in recorded on login.",
    "timestamp": 1765317400000,
    "integrityHash": "<sha256-hex>"
  }
}
```

**Response `200 OK`:**
```json
{
  "ok": true,
  "lastCheckInAt": 1765317400000,
  "syncVersion": 14
}
```

---

## Full Vault Synchronization Endpoints

### `GET /api/vault/state`
Loads the caller's encrypted `VaultDatabaseState` (user KDF metadata, encrypted vault items, nominees, policies, rules, wrapped Shamir shares, claims, votes, and the latest `500` audit logs and notifications) for fast multi-device synchronization.

**Response `200 OK`:** `VaultDatabaseState` JSON object.

### `PUT /api/vault/state`
Atomically persists the caller's encrypted `VaultDatabaseState` inside a single SQL transaction using **differential chunked multi-row upserts** (200 rows/batch), targeted orphan pruning for deleted IDs, and append-only insertion for `audit_logs` and `notifications`.

- Enforces zero-knowledge validation via `validateVaultStatePayload()`.
- Returns `400 Bad Request` if any item contains plaintext fields or is missing AES-256-GCM ciphertext, IV, auth tag, or wrapped DEK fields.

**Response `200 OK`:**
```json
{ "ok": true }
```

### `DELETE /api/vault/state`
Clears all vault items, encrypted blobs, nominees, policies, rules, shares, claims, votes, notifications, and audit logs for the authenticated user and resets `vault_initialized` to `false`.

---

## Granular Paginated CRUD Endpoints

All list endpoints accept optional query parameters `?limit=100&offset=0` (clamped to `limit: 1..500`, `offset >= 0`).

### Encrypted Vault Items
- `GET /api/vault/items[?limit=&offset=]` — Lists encrypted vault items ordered by `createdAt DESC`.
- `POST /api/vault/items` — Creates an encrypted vault item (`SECRET`, `NOTE`, `DOCUMENT`, or `CONFESSION`). Returns `201 Created`.
- `PUT /api/vault/items/:id` — Updates (or re-encrypts) an existing encrypted vault item.
- `DELETE /api/vault/items/:id` — Deletes an encrypted vault item and cascades removal of its linked policy rules and Shamir key shares using composite `(owner_uid, vault_item_id)` indexes.

### Encrypted Binary Document Blobs
Supports encrypted binary files up to **25 MB raw** (`413 Payload Too Large` if exceeded). Stored server-side as compact raw binary (`LONGBLOB` in MySQL / `BYTEA` in PostgreSQL) to eliminate 33% Base64 storage overhead. `blobId` must match `/^[a-zA-Z0-9._-]{3,160}$/`.

- `PUT /api/vault/blobs/:blobId` — Body: `{ "ciphertextB64": "...", "sizeBytes": 1048576 }`.
- `GET /api/vault/blobs/:blobId` — Returns `{ "ciphertextB64": "...", "sizeBytes": 1048576 }` or `404 Not Found`.
- `DELETE /api/vault/blobs/:blobId` — Deletes the encrypted binary document blob.

### Nominees
- `GET /api/vault/nominees[?limit=&offset=]` — Lists nominees ordered by `invitedAt DESC`.
- `POST /api/vault/nominees` — Registers a new nominee.
- `PUT /api/vault/nominees/:id` — Updates nominee profile, RSA public key, or verification status.
- `DELETE /api/vault/nominees/:id` — Removes a nominee and purges their key shares via `(owner_uid, nominee_id)` index.

### Release Policies
- `GET /api/vault/policies[?limit=&offset=]` — Lists release policies ordered by `createdAt DESC`.
- `POST /api/vault/policies` — Creates a release policy (`inactivityDays`: `1..3650`).
- `PUT /api/vault/policies/:id` — Updates policy settings or escalation state.
- `DELETE /api/vault/policies/:id` — Deletes a policy along with its rules and shares.

### Audit Trail
- `GET /api/vault/audit[?limit=100&offset=0]` — Returns paginated SHA-256 hash-chained audit logs ordered newest-first (`max: 500/page`) along with `{ auditLogs, pagination: { limit, offset, count } }`.

---

## Error Codes & Validation

All `/api/*` errors return clean, redacted JSON (`{ "error": "..." }`) with zero stack traces or server paths, including malformed JSON payloads and unknown `/api/*` routes. Entity IDs (`:id`) must match `/^[a-zA-Z0-9._:-]{1,128}$/`, binary uploads require valid Base64 (`ciphertextB64`), and `PUT /api/vault/state` enforces per-collection array ceilings.

| HTTP Status | Meaning |
| :--- | :--- |
| `400 Bad Request` | Malformed JSON, invalid entity/blob ID, invalid Base64, array limit exceeded, or zero-knowledge validation failure |
| `401 Unauthorized` | Missing, invalid, or expired Firebase ID Bearer token |
| `404 Not Found` | Unknown `/api/*` endpoint, sealed `/api/setup/*` route, or missing encrypted blob |
| `413 Payload Too Large` | Request body or encrypted document exceeds the 25 MB per-file limit |
| `429 Too Many Requests` | Sliding-window API rate limit exceeded (check `Retry-After`) |
| `500 Internal Server Error` | Sanitized server or database persistence error |
