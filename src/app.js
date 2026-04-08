const express = require('express');
const store = require('./store');
const { computeRisk } = require('./risk');
const { createChallenge, verifyChallenge } = require('./challenge');
const { authenticate } = require('./middleware/auth');
const { ingestLimiter, challengeLimiter } = require('./middleware/rateLimit');
const { validateEvent, validateIngestRequest } = require('./validation');

const app = express();
app.use(express.json({ limit: '1mb' }));

// --------------------------------------------------
// Health check (no auth required)
// --------------------------------------------------
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString()
  });
});

// --------------------------------------------------
// POST /v1/events - Ingest session events
// --------------------------------------------------
app.post('/v1/events', authenticate, ingestLimiter, (req, res) => {
  // Request-level idempotency
  const idempotencyKey = req.headers['idempotency-key'];
  if (idempotencyKey) {
    const cached = store.getIdempotencyResponse(idempotencyKey);
    if (cached) {
      return res.status(200).json(cached);
    }
  }

  // Validate request shape
  const reqValidation = validateIngestRequest(req.body);
  if (!reqValidation.valid) {
    return res.status(400).json({
      error: 'invalid_request',
      message: reqValidation.errors[0],
      details: { errors: reqValidation.errors }
    });
  }

  let accepted = 0;
  let duplicates = 0;
  const errors = [];

  for (let i = 0; i < req.body.events.length; i++) {
    const event = req.body.events[i];

    // Validate individual event
    const validation = validateEvent(event, i);
    if (!validation.valid) {
      errors.push({
        event_id: event.event_id || `unknown_${i}`,
        error: validation.errors.join('; ')
      });
      continue;
    }

    // Attempt to store (handles dedup internally)
    const wasNew = store.addEvent(event);
    if (wasNew) {
      accepted += 1;
    } else {
      duplicates += 1;
    }
  }

  const response = { accepted, duplicates };
  if (errors.length > 0) {
    response.errors = errors;
  }

  // Cache for idempotency
  if (idempotencyKey) {
    store.setIdempotencyResponse(idempotencyKey, response);
  }

  res.status(200).json(response);
});

// --------------------------------------------------
// GET /v1/accounts/:account_id/signals
// --------------------------------------------------
app.get('/v1/accounts/:account_id/signals', authenticate, (req, res) => {
  const accountId = req.params.account_id;
  const signals = store.getAggregation(accountId);

  if (!signals) {
    return res.status(404).json({
      error: 'not_found',
      message: `No data found for account: ${accountId}`
    });
  }

  res.json(signals);
});

// --------------------------------------------------
// GET /v1/accounts/:account_id/risk
// --------------------------------------------------
app.get('/v1/accounts/:account_id/risk', authenticate, (req, res) => {
  const accountId = req.params.account_id;
  const risk = computeRisk(accountId);

  if (!risk) {
    return res.status(404).json({
      error: 'not_found',
      message: `No data found for account: ${accountId}`
    });
  }

  res.json(risk);
});

// --------------------------------------------------
// POST /v1/challenge - Request OTP challenge
// --------------------------------------------------
app.post('/v1/challenge', authenticate, challengeLimiter, (req, res) => {
  const { account_id, session_id, email } = req.body;

  if (!account_id || !session_id) {
    return res.status(400).json({
      error: 'invalid_request',
      message: 'Missing required fields: account_id, session_id'
    });
  }

  const result = createChallenge(account_id, session_id, email);
  res.status(201).json(result);
});

// --------------------------------------------------
// POST /v1/challenge/verify - Verify OTP code
// --------------------------------------------------
app.post('/v1/challenge/verify', authenticate, challengeLimiter, (req, res) => {
  const { challenge_id, code } = req.body;

  if (!challenge_id || !code) {
    return res.status(400).json({
      error: 'invalid_request',
      message: 'Missing required fields: challenge_id, code'
    });
  }

  // Validate code format
  if (!/^[0-9]{6}$/.test(code)) {
    return res.status(400).json({
      error: 'invalid_request',
      message: 'Code must be a 6-digit number'
    });
  }

  const result = verifyChallenge(challenge_id, code);

  if (result.success) {
    return res.json({
      verified: true,
      account_id: result.account_id,
      session_id: result.session_id
    });
  }

  // Map error types to appropriate HTTP status codes
  if (result.error === 'challenge_not_found') {
    return res.status(404).json({
      error: result.error,
      message: result.message
    });
  }

  return res.status(400).json({
    error: result.error,
    message: result.message
  });
});

// --------------------------------------------------
// Global error handler
// --------------------------------------------------
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({
    error: 'internal_error',
    message: 'An unexpected error occurred'
  });
});

module.exports = app;
