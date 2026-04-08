# Trust Signals Pipeline

A service that ingests session events, computes trust signals, and offers step-up verification for suspicious accounts.

## Prerequisites

- Node.js 18 or higher
- npm

## Quick Start

```bash
# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Start the server
npm start
```

The server starts on port 8080 by default. You can change this by setting the PORT environment variable in `.env`.

## Running Tests

```bash
npm test
```

This runs all 28 tests covering authentication, event ingestion, signal aggregation, risk scoring, challenge flow, and rate limiting.

## Running Fixture Data

With the server running in one terminal:

```bash
npm start
```

In another terminal:

```bash
npm run fixtures
```

This works on all platforms including Windows. It loads all four fixture files (normal, sharing, ambiguous, chaos), then queries signals and risk scores for every account, and demonstrates the challenge flow with a wrong code followed by a correct code.

On Linux/Mac you can also use: `bash scripts/run-fixtures.sh`

## API Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | /health | Health check (no auth) |
| POST | /v1/events | Ingest a batch of session events |
| GET | /v1/accounts/:id/signals | Get aggregated signals for an account |
| GET | /v1/accounts/:id/risk | Get risk score with breakdown |
| POST | /v1/challenge | Create an OTP challenge |
| POST | /v1/challenge/verify | Verify an OTP code |

All endpoints except /health require an `X-API-Key` header.

## Example Requests

### Ingest events

```bash
curl -X POST http://localhost:8080/v1/events \
  -H "Content-Type: application/json" \
  -H "X-API-Key: sk_test_assignment_only_not_real" \
  -d '{
    "events": [{
      "event_id": "evt_001",
      "account_id": "user_42",
      "session_id": "sess_01",
      "timestamp": "2026-04-01T10:00:00Z",
      "client": { "surface": "publisher_backend", "sdk_version": "1.2.0" },
      "device": { "fingerprint": "fp_abc", "screen": "1920x1080", "timezone": "America/New_York", "locale": "en-US" },
      "network": { "ip": "203.0.113.42" }
    }]
  }'
```

### Check risk score

```bash
curl http://localhost:8080/v1/accounts/user_42/risk \
  -H "X-API-Key: sk_test_assignment_only_not_real"
```

### Create and verify challenge

```bash
# Create
curl -X POST http://localhost:8080/v1/challenge \
  -H "Content-Type: application/json" \
  -H "X-API-Key: sk_test_assignment_only_not_real" \
  -d '{"account_id":"user_42","session_id":"sess_01"}'

# Verify (use the challenge_id and code from the response above)
curl -X POST http://localhost:8080/v1/challenge/verify \
  -H "Content-Type: application/json" \
  -H "X-API-Key: sk_test_assignment_only_not_real" \
  -d '{"challenge_id":"chal_xxx","code":"123456"}'
```

## Project Structure

```
trust-signals-pipeline/
  openapi/
    trust-signals.yaml      # OpenAPI 3.1 specification
  src/
    index.js                # Entry point
    app.js                  # Express app with all routes
    store.js                # In-memory data store
    risk.js                 # Risk scoring engine
    challenge.js            # OTP challenge manager
    validation.js           # Input validation
    middleware/
      auth.js               # API key authentication
      rateLimit.js          # Sliding window rate limiter
  tests/
    api.test.js             # 28 tests using Node.js built-in test runner
  scripts/
    run-fixtures.sh         # Load fixtures and display results
  data/
    events-normal.jsonl     # Clean single-user traffic
    events-sharing.jsonl    # Obvious account sharing
    events-ambiguous.jsonl  # Travel, VPN, and family edge cases
    events-chaos.jsonl      # Duplicates and out-of-order events
  questions/
    answers.md              # Written question responses
  DESIGN.md                 # Architecture, risk formula, tradeoffs
  README.md                 # This file
```

## Design Decisions

See [DESIGN.md](DESIGN.md) for detailed documentation of the architecture, risk scoring formula, security considerations, and tradeoffs.
