import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAeternaApiRouter, signSessionToken, type SqlExecutor } from './routes';

function createMockDb() {
  const queries: Array<{ text: string; params: unknown[] }> = [];
  const db: SqlExecutor = {
    async query<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
      queries.push({ text, params });
      if (text.includes('SELECT id FROM release_policies')) {
        const policyId = params[0];
        return { rows: (policyId === 'pol_owned' ? [{ id: 'pol_owned' }] : []) as T[] };
      }
      return { rows: [] as T[] };
    },
  };
  return { db, queries };
}

test('Express REST API enforces Bearer auth, zero-knowledge plaintext ban, and policy ownership', async () => {
  const { db, queries } = createMockDb();
  const app = express();
  app.use('/api', createAeternaApiRouter(db));

  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Health check open
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);

    // 2. Unauthenticated request rejected with 401
    const unauth = await fetch(`${baseUrl}/vault/items`);
    assert.equal(unauth.status, 401);

    const token = signSessionToken('usr_owner_1');
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 3. Plaintext field rejected by Zero-Knowledge boundary (400)
    const leakAttempt = await fetch(`${baseUrl}/vault/items`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ id: 'i1', type: 'SECRET', plaintext: 'my-secret' }),
    });
    assert.equal(leakAttempt.status, 400);

    // 4. Valid encrypted vault item accepted with parameterized SQL
    const validItem = await fetch(`${baseUrl}/vault/items`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'itm_1',
        type: 'SECRET',
        encryptedTitleB64: 'AAA',
        titleIvB64: 'BBB',
        titleAuthTagB64: 'CCC',
        encryptedPayloadB64: 'DDD',
        payloadIvB64: 'EEE',
        payloadAuthTagB64: 'FFF',
        wrappedDekB64: 'GGG',
        wrappedDekIvB64: 'HHH',
      }),
    });
    assert.equal(validItem.status, 201);
    assert.equal(queries[queries.length - 1].params[1], 'usr_owner_1');

    // 5. Foreign policy share upload blocked with 403 ownership check
    const foreignShares = await fetch(`${baseUrl}/policies/pol_other/shares`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ shares: [] }),
    });
    assert.equal(foreignShares.status, 403);

    // 6. Owner veto check-in resets policies and revokes active claims
    const vetoRes = await fetch(`${baseUrl}/owner/veto-checkin`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(vetoRes.status, 200);
  } finally {
    server.close();
  }
});
