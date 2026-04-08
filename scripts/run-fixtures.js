/**
 * Cross-platform fixture runner.
 * Loads all fixture data files, displays signals and risk scores,
 * and demonstrates the challenge flow.
 *
 * Usage: node scripts/run-fixtures.js
 * (Server must be running on localhost:8080)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'http://localhost:8080';
const API_KEY = process.env.INGEST_API_KEY || 'sk_test_assignment_only_not_real';
const DATA_DIR = path.join(__dirname, '..', 'data');

function makeRequest(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE_URL);
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': API_KEY
      }
    };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve(data); }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function loadFixtureFile(filename) {
  const filePath = path.join(DATA_DIR, filename);
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
  return lines.map(line => JSON.parse(line));
}

async function main() {
  console.log('============================================');
  console.log('  Trust Signals Pipeline - Fixture Runner');
  console.log('============================================\n');

  // Check health
  try {
    const health = await makeRequest('GET', '/health');
    console.log('Server is healthy:', health.status);
  } catch (err) {
    console.log('ERROR: Server is not running at', BASE_URL);
    console.log('Start it with: npm start');
    process.exit(1);
  }

  console.log('');

  // Load fixtures
  const fixtures = [
    { file: 'events-normal.jsonl', label: 'Normal traffic' },
    { file: 'events-sharing.jsonl', label: 'Sharing pattern' },
    { file: 'events-ambiguous.jsonl', label: 'Ambiguous cases' },
    { file: 'events-chaos.jsonl', label: 'Chaos (duplicates + out-of-order)' }
  ];

  for (const fixture of fixtures) {
    const events = loadFixtureFile(fixture.file);
    const result = await makeRequest('POST', '/v1/events', { events });
    console.log(`--- ${fixture.label} (${fixture.file}) ---`);
    console.log(`  Accepted: ${result.accepted}, Duplicates: ${result.duplicates}`);
    if (result.errors && result.errors.length > 0) {
      console.log(`  Errors: ${JSON.stringify(result.errors)}`);
    }
    console.log('');
  }

  // Show signals and risk for each account
  console.log('============================================');
  console.log('  Signals & Risk Scores');
  console.log('============================================\n');

  const accounts = [
    'user_alice', 'user_bob', 'user_shared',
    'user_traveler', 'user_vpn', 'user_family', 'user_chaos'
  ];

  for (const account of accounts) {
    const signals = await makeRequest('GET', `/v1/accounts/${account}/signals`);
    const risk = await makeRequest('GET', `/v1/accounts/${account}/risk`);

    console.log(`--- ${account} ---`);
    console.log(`  Events: ${signals.event_count}  Sessions: ${signals.distinct_sessions}  Fingerprints: ${signals.distinct_fingerprints}  IPs: ${signals.distinct_ip_prefixes}`);
    console.log(`  Risk Score: ${risk.risk_score}  Recommendation: ${risk.recommendation}`);
    console.log(`  Breakdown: fingerprint=${risk.breakdown.fingerprint_factor} ip=${risk.breakdown.ip_factor} velocity=${risk.breakdown.session_velocity_factor} timezone=${risk.breakdown.timezone_factor}`);
    console.log('');
  }

  // Challenge flow demo
  console.log('============================================');
  console.log('  Challenge Flow Demo');
  console.log('============================================\n');

  console.log('--- Creating challenge for user_shared ---');
  const challenge = await makeRequest('POST', '/v1/challenge', {
    account_id: 'user_shared',
    session_id: 'sess_s1',
    email: 'test@example.com'
  });
  console.log(`  Challenge ID: ${challenge.challenge_id}`);
  console.log(`  OTP Code: ${challenge.code}`);
  console.log(`  Expires: ${challenge.expires_at}`);
  console.log('');

  // Wrong code
  console.log('--- Verifying with wrong code (000000) ---');
  const wrongResult = await makeRequest('POST', '/v1/challenge/verify', {
    challenge_id: challenge.challenge_id,
    code: '000000'
  });
  console.log(`  Result: ${wrongResult.error} - ${wrongResult.message}`);
  console.log('');

  // Correct code
  console.log('--- Verifying with correct code ---');
  const correctResult = await makeRequest('POST', '/v1/challenge/verify', {
    challenge_id: challenge.challenge_id,
    code: challenge.code
  });
  console.log(`  Verified: ${correctResult.verified}`);
  console.log(`  Account: ${correctResult.account_id}`);
  console.log(`  Session: ${correctResult.session_id}`);
  console.log('');

  console.log('============================================');
  console.log('  Done!');
  console.log('============================================');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
