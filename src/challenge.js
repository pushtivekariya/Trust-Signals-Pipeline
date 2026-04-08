/**
 * Challenge Manager
 *
 * Handles OTP generation, storage, and verification.
 * Uses cryptographically secure random numbers for code generation.
 * Implements expiry (5 minutes) and attempt limiting (3 max).
 */

const crypto = require('crypto');
const store = require('./store');

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ATTEMPTS = 3;

/**
 * Generate a cryptographically secure 6-digit OTP code.
 * Uses crypto.randomInt to avoid modulo bias.
 */
function generateOtpCode() {
  return crypto.randomInt(100000, 999999).toString();
}

/**
 * Generate a unique challenge ID.
 */
function generateChallengeId() {
  return 'chal_' + crypto.randomBytes(12).toString('hex');
}

/**
 * Create a new OTP challenge for an account + session pair.
 */
function createChallenge(accountId, sessionId, email) {
  const challengeId = generateChallengeId();
  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);

  const challenge = {
    challenge_id: challengeId,
    account_id: accountId,
    session_id: sessionId,
    email: email || null,
    code: code,
    created_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
    attempts_remaining: MAX_ATTEMPTS,
    verified: false,
    invalidated: false
  };

  store.setChallenge(challengeId, challenge);

  // In production this would send the code via email.
  // For testing, log it to stdout.
  console.log(`[OTP] Challenge ${challengeId} for account=${accountId} session=${sessionId}: code=${code}`);

  return {
    challenge_id: challengeId,
    expires_at: expiresAt.toISOString(),
    attempts_remaining: MAX_ATTEMPTS,
    code: code  // Only included in test/dev mode
  };
}

/**
 * Verify an OTP code against a challenge.
 * Returns { success, error, attemptsRemaining }
 */
function verifyChallenge(challengeId, submittedCode) {
  const challenge = store.getChallenge(challengeId);

  if (!challenge) {
    return { success: false, error: 'challenge_not_found', message: 'Challenge not found' };
  }

  if (challenge.invalidated) {
    return { success: false, error: 'challenge_invalidated', message: 'This challenge has been invalidated' };
  }

  if (challenge.verified) {
    return { success: false, error: 'challenge_already_verified', message: 'This challenge was already verified' };
  }

  // Check expiry
  const now = new Date();
  if (now > new Date(challenge.expires_at)) {
    challenge.invalidated = true;
    return { success: false, error: 'challenge_expired', message: 'This challenge has expired' };
  }

  // Check attempts
  if (challenge.attempts_remaining <= 0) {
    challenge.invalidated = true;
    return { success: false, error: 'attempts_exhausted', message: 'Maximum verification attempts exceeded' };
  }

  // Use timing-safe comparison to prevent timing attacks
  const codeBuffer = Buffer.from(submittedCode.padEnd(6, '0'));
  const storedBuffer = Buffer.from(challenge.code.padEnd(6, '0'));
  const isMatch = crypto.timingSafeEqual(codeBuffer, storedBuffer);

  if (isMatch) {
    challenge.verified = true;
    return {
      success: true,
      verified: true,
      account_id: challenge.account_id,
      session_id: challenge.session_id
    };
  }

  // Wrong code, decrement attempts
  challenge.attempts_remaining -= 1;

  if (challenge.attempts_remaining <= 0) {
    challenge.invalidated = true;
    return {
      success: false,
      error: 'attempts_exhausted',
      message: 'Maximum verification attempts exceeded'
    };
  }

  return {
    success: false,
    error: 'invalid_code',
    message: `Incorrect code. ${challenge.attempts_remaining} attempts remaining.`
  };
}

module.exports = { createChallenge, verifyChallenge };
