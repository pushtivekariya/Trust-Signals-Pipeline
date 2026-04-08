const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

// Set env before loading app
process.env.INGEST_API_KEY = 'sk_test_assignment_only_not_real';
process.env.PORT = '0'; // random port

const app = require('../src/app');
const store = require('../src/store');

const API_KEY = 'sk_test_assignment_only_not_real';

let server;
let baseUrl;

function request(method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const merged = {
      'Content-Type': 'application/json',
      'X-API-Key': API_KEY,
      ...headers
    };
    // Remove headers with empty or undefined values
    for (const key of Object.keys(merged)) {
      if (!merged[key]) delete merged[key];
    }
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: merged
    };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(data); } catch { parsed = data; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function loadFixture(filename) {
  const filePath = path.join(__dirname, '..', 'data', filename);
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  return lines.map(line => JSON.parse(line));
}

before((_, done) => {
  server = app.listen(0, () => {
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    done();
  });
});

after((_, done) => {
  server.close(done);
});

beforeEach(() => {
  store.reset();
});

// ---- Health Check ----
describe('Health Check', () => {
  it('returns ok status without auth', async () => {
    const res = await request('GET', '/health', null, { 'X-API-Key': undefined });
    // Health endpoint doesn't require auth, but our helper sends it anyway
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });
});

// ---- Authentication ----
describe('Authentication', () => {
  it('rejects requests without API key', async () => {
    const res = await request('GET', '/v1/accounts/test/signals', null, { 'X-API-Key': '' });
    assert.equal(res.status, 401);
  });

  it('rejects requests with wrong API key', async () => {
    const res = await request('GET', '/v1/accounts/test/signals', null, { 'X-API-Key': 'wrong_key' });
    assert.equal(res.status, 401);
  });
});

// ---- Event Ingestion ----
describe('Event Ingestion', () => {
  it('accepts valid events', async () => {
    const events = loadFixture('events-normal.jsonl');
    const res = await request('POST', '/v1/events', { events });
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, 8);
    assert.equal(res.body.duplicates, 0);
  });

  it('rejects empty events array', async () => {
    const res = await request('POST', '/v1/events', { events: [] });
    assert.equal(res.status, 400);
  });

  it('rejects missing events field', async () => {
    const res = await request('POST', '/v1/events', { data: [] });
    assert.equal(res.status, 400);
  });

  it('handles duplicate event IDs', async () => {
    const events = loadFixture('events-chaos.jsonl');
    const res = await request('POST', '/v1/events', { events });
    assert.equal(res.status, 200);
    // chaos file has 12 lines but only 8 unique event IDs
    assert.equal(res.body.accepted, 8);
    assert.equal(res.body.duplicates, 4);
  });

  it('supports idempotency key', async () => {
    const events = loadFixture('events-normal.jsonl').slice(0, 2);
    const headers = { 'Idempotency-Key': 'test-key-001' };

    const res1 = await request('POST', '/v1/events', { events }, headers);
    assert.equal(res1.body.accepted, 2);

    const res2 = await request('POST', '/v1/events', { events }, headers);
    assert.equal(res2.body.accepted, 2); // returns cached response
    assert.equal(res2.body.duplicates, 0); // same cached response
  });

  it('rejects batches over 100 events', async () => {
    const events = Array.from({ length: 101 }, (_, i) => ({
      event_id: `evt_overflow_${i}`,
      account_id: 'user_test',
      session_id: 'sess_test',
      timestamp: '2026-04-01T10:00:00Z',
      client: { surface: 'publisher_backend' },
      device: { fingerprint: 'fp_test' },
      network: { ip: '10.0.0.1' }
    }));
    const res = await request('POST', '/v1/events', { events });
    assert.equal(res.status, 400);
  });
});

// ---- Signals Aggregation ----
describe('Signals Aggregation', () => {
  it('returns correct signals for normal user', async () => {
    const events = loadFixture('events-normal.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_alice/signals');
    assert.equal(res.status, 200);
    assert.equal(res.body.event_count, 5);
    assert.equal(res.body.distinct_sessions, 2);
    assert.equal(res.body.distinct_fingerprints, 1);
    assert.equal(res.body.distinct_ip_prefixes, 1);
  });

  it('returns correct signals for sharing account', async () => {
    const events = loadFixture('events-sharing.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_shared/signals');
    assert.equal(res.status, 200);
    assert.equal(res.body.event_count, 10);
    assert.equal(res.body.distinct_sessions, 5);
    assert.equal(res.body.distinct_fingerprints, 5);
    assert.equal(res.body.distinct_ip_prefixes, 5);
  });

  it('handles out-of-order timestamps correctly', async () => {
    const events = loadFixture('events-chaos.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_chaos/signals');
    assert.equal(res.status, 200);
    assert.equal(res.body.event_count, 8); // 8 unique events
    assert.equal(res.body.first_seen, '2026-04-01T10:00:00Z');
    assert.equal(res.body.last_seen, '2026-04-01T11:10:00Z');
  });

  it('returns 404 for unknown account', async () => {
    const res = await request('GET', '/v1/accounts/nonexistent/signals');
    assert.equal(res.status, 404);
  });
});

// ---- Risk Scoring ----
describe('Risk Scoring', () => {
  it('scores normal user as low risk', async () => {
    const events = loadFixture('events-normal.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_alice/risk');
    assert.equal(res.status, 200);
    assert.ok(res.body.risk_score <= 0.15, `Expected low risk, got ${res.body.risk_score}`);
    assert.equal(res.body.recommendation, 'allow');
  });

  it('scores sharing account as high risk', async () => {
    const events = loadFixture('events-sharing.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_shared/risk');
    assert.equal(res.status, 200);
    assert.ok(res.body.risk_score >= 0.6, `Expected high risk, got ${res.body.risk_score}`);
    assert.notEqual(res.body.recommendation, 'allow');
  });

  it('scores traveler as low-to-moderate risk (same device)', async () => {
    const events = loadFixture('events-ambiguous.jsonl').filter(e => e.account_id === 'user_traveler');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_traveler/risk');
    assert.equal(res.status, 200);
    // Traveler has same fingerprint across locations so should be reduced
    assert.ok(res.body.risk_score <= 0.35, `Expected low risk for traveler, got ${res.body.risk_score}`);
  });

  it('scores VPN user as low risk (same device, rotating IPs)', async () => {
    const events = loadFixture('events-ambiguous.jsonl').filter(e => e.account_id === 'user_vpn');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_vpn/risk');
    assert.equal(res.status, 200);
    assert.ok(res.body.risk_score <= 0.35, `Expected low risk for VPN user, got ${res.body.risk_score}`);
  });

  it('scores family account as low-to-moderate (same IP, multiple devices)', async () => {
    const events = loadFixture('events-ambiguous.jsonl').filter(e => e.account_id === 'user_family');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_family/risk');
    assert.equal(res.status, 200);
    // Multiple fingerprints on same IP should be reduced
    assert.ok(res.body.risk_score <= 0.35, `Expected low risk for family, got ${res.body.risk_score}`);
  });

  it('includes breakdown in response', async () => {
    const events = loadFixture('events-sharing.jsonl');
    await request('POST', '/v1/events', { events });

    const res = await request('GET', '/v1/accounts/user_shared/risk');
    assert.ok(res.body.breakdown);
    assert.ok('fingerprint_factor' in res.body.breakdown);
    assert.ok('ip_factor' in res.body.breakdown);
    assert.ok('session_velocity_factor' in res.body.breakdown);
    assert.ok('timezone_factor' in res.body.breakdown);
  });

  it('returns 404 for unknown account', async () => {
    const res = await request('GET', '/v1/accounts/nonexistent/risk');
    assert.equal(res.status, 404);
  });
});

// ---- Challenge Flow ----
describe('Challenge Flow', () => {
  it('creates a challenge successfully', async () => {
    const res = await request('POST', '/v1/challenge', {
      account_id: 'user_test',
      session_id: 'sess_test',
      email: 'test@example.com'
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.challenge_id);
    assert.ok(res.body.code);
    assert.equal(res.body.attempts_remaining, 3);
  });

  it('verifies correct OTP code', async () => {
    const createRes = await request('POST', '/v1/challenge', {
      account_id: 'user_test',
      session_id: 'sess_test'
    });

    const verifyRes = await request('POST', '/v1/challenge/verify', {
      challenge_id: createRes.body.challenge_id,
      code: createRes.body.code
    });

    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.verified, true);
    assert.equal(verifyRes.body.account_id, 'user_test');
  });

  it('rejects incorrect OTP code', async () => {
    const createRes = await request('POST', '/v1/challenge', {
      account_id: 'user_test',
      session_id: 'sess_test'
    });

    const verifyRes = await request('POST', '/v1/challenge/verify', {
      challenge_id: createRes.body.challenge_id,
      code: '000000'
    });

    assert.equal(verifyRes.status, 400);
    assert.equal(verifyRes.body.error, 'invalid_code');
  });

  it('invalidates after 3 failed attempts', async () => {
    const createRes = await request('POST', '/v1/challenge', {
      account_id: 'user_test',
      session_id: 'sess_test'
    });
    const challengeId = createRes.body.challenge_id;

    // Attempt 1 - wrong
    await request('POST', '/v1/challenge/verify', {
      challenge_id: challengeId, code: '000001'
    });

    // Attempt 2 - wrong
    await request('POST', '/v1/challenge/verify', {
      challenge_id: challengeId, code: '000002'
    });

    // Attempt 3 - wrong, should exhaust
    const res3 = await request('POST', '/v1/challenge/verify', {
      challenge_id: challengeId, code: '000003'
    });
    assert.equal(res3.body.error, 'attempts_exhausted');

    // Attempt 4 - should be invalidated
    const res4 = await request('POST', '/v1/challenge/verify', {
      challenge_id: challengeId, code: '000004'
    });
    assert.equal(res4.body.error, 'challenge_invalidated');
  });

  it('rejects missing fields', async () => {
    const res = await request('POST', '/v1/challenge', {
      account_id: 'user_test'
    });
    assert.equal(res.status, 400);
  });

  it('rejects invalid code format', async () => {
    const createRes = await request('POST', '/v1/challenge', {
      account_id: 'user_test',
      session_id: 'sess_test'
    });

    const res = await request('POST', '/v1/challenge/verify', {
      challenge_id: createRes.body.challenge_id,
      code: 'abcdef'
    });
    assert.equal(res.status, 400);
  });

  it('returns 404 for unknown challenge', async () => {
    const res = await request('POST', '/v1/challenge/verify', {
      challenge_id: 'chal_nonexistent',
      code: '123456'
    });
    assert.equal(res.status, 404);
  });
});

// ---- Rate Limiting ----
describe('Rate Limiting', () => {
  it('includes rate limit headers', async () => {
    const events = [loadFixture('events-normal.jsonl')[0]];
    const res = await request('POST', '/v1/events', { events });
    assert.ok(res.headers['x-ratelimit-limit']);
    assert.ok(res.headers['x-ratelimit-remaining']);
    assert.ok(res.headers['x-ratelimit-reset']);
  });
});
