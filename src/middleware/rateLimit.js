/**
 * Rate limiting middleware using a sliding window counter.
 * Supports different limits for different endpoint groups.
 *
 * Ingest endpoints: 100 requests/minute per API key
 * Challenge endpoints: 20 requests/minute per API key
 */

const store = require('../store');

const WINDOW_MS = 60 * 1000; // 1 minute

function createRateLimiter(maxRequests) {
  return function rateLimit(req, res, next) {
    const key = `rate:${req.apiKey || 'anonymous'}:${maxRequests}`;
    const result = store.checkRateLimit(key, maxRequests, WINDOW_MS);

    // Always set rate limit headers
    res.set('X-RateLimit-Limit', result.limit.toString());
    res.set('X-RateLimit-Remaining', result.remaining.toString());
    res.set('X-RateLimit-Reset', result.resetAt.toString());

    if (!result.allowed) {
      res.set('Retry-After', result.retryAfter.toString());
      return res.status(429).json({
        error: 'rate_limit_exceeded',
        message: `Too many requests. Retry after ${result.retryAfter} seconds.`
      });
    }

    next();
  };
}

const ingestLimiter = createRateLimiter(100);
const challengeLimiter = createRateLimiter(20);

module.exports = { ingestLimiter, challengeLimiter };
