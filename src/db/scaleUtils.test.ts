import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import zlib from 'node:zlib';
import {
  buildInPlaceholders,
  buildValuePlaceholders,
  chunkArray,
  decodeBase64ToBinary,
  encodeBinaryToBase64,
  parsePaginationParams,
  parsePositiveIntEnv,
} from './scaleUtils.ts';
import { createJsonCompressionMiddleware, createRateLimiter } from '../middleware/rateLimit.ts';

test('chunkArray splits large datasets into bounded batch sizes', () => {
  const rows = Array.from({ length: 450 }, (_, i) => i + 1);
  const chunks = chunkArray(rows, 200);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 200);
  assert.equal(chunks[1].length, 200);
  assert.equal(chunks[2].length, 50);
  assert.deepEqual(chunkArray([], 200), []);
});

test('parsePaginationParams clamps invalid, negative, and oversized inputs', () => {
  assert.deepEqual(parsePaginationParams({}), { limit: 100, offset: 0 });
  assert.deepEqual(parsePaginationParams({ limit: '50', offset: '150' }), { limit: 50, offset: 150 });
  assert.deepEqual(parsePaginationParams({ limit: '999999', offset: '-10' }), { limit: 500, offset: 0 });
  assert.deepEqual(parsePaginationParams({ limit: 'abc', offset: 'NaN' }), { limit: 100, offset: 0 });
});

test('buildValuePlaceholders and buildInPlaceholders produce safe parameterized templates', () => {
  assert.equal(buildValuePlaceholders(2, 3), '(?, ?, ?), (?, ?, ?)');
  assert.equal(buildInPlaceholders(4), '?, ?, ?, ?');
  assert.throws(() => buildValuePlaceholders(0, 3));
  assert.throws(() => buildInPlaceholders(-1));
});

test('binary blob encoding round-trips cleanly and reduces storage size vs Base64', () => {
  const original = Buffer.from('Aeterna-Zero-Knowledge-AES256-GCM-Ciphertext-Sample-Payload-0123456789');
  const b64 = encodeBinaryToBase64(original);
  const decoded = decodeBase64ToBinary(b64);
  assert.equal(Buffer.compare(original, decoded), 0);
  assert.ok(decoded.byteLength < Buffer.byteLength(b64, 'utf8'));
});

test('parsePositiveIntEnv enforces safe min/max bounds', () => {
  assert.equal(parsePositiveIntEnv(undefined, 25, 2, 200), 25);
  assert.equal(parsePositiveIntEnv('50', 25, 2, 200), 50);
  assert.equal(parsePositiveIntEnv('1', 25, 2, 200), 2);
  assert.equal(parsePositiveIntEnv('999', 25, 2, 200), 200);
  assert.equal(parsePositiveIntEnv('not-a-number', 25, 2, 200), 25);
});

test('createRateLimiter enforces sliding window limits and sets standard headers', async () => {
  const app = express();
  app.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2 }));
  app.get('/ping', (_req, res) => res.json({ ok: true }));

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const r1 = await fetch(`http://127.0.0.1:${port}/ping`);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-ratelimit-limit'), '2');
    assert.equal(r1.headers.get('x-ratelimit-remaining'), '1');

    const r2 = await fetch(`http://127.0.0.1:${port}/ping`);
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-ratelimit-remaining'), '0');

    const r3 = await fetch(`http://127.0.0.1:${port}/ping`);
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get('retry-after')) >= 1);
  } finally {
    server.close();
  }
});

test('createJsonCompressionMiddleware gzips payloads above threshold', async () => {
  const app = express();
  app.use(createJsonCompressionMiddleware(128));
  app.get('/large', (_req, res) =>
    res.json({ data: 'encrypted-vault-metadata-'.repeat(40) })
  );

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/large`, {
      headers: { 'Accept-Encoding': 'gzip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    const json = (await res.json()) as { data: string };
    assert.ok(json.data.startsWith('encrypted-vault-metadata-'));

    // Sanity check raw gzip helper
    const rawCompressed = zlib.gzipSync(Buffer.from(JSON.stringify(json)));
    assert.ok(rawCompressed.byteLength < JSON.stringify(json).length);
  } finally {
    server.close();
  }
});
