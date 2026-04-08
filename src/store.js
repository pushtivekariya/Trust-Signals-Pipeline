/**
 * In-memory data store for events, aggregations, and challenges.
 * In production this would be backed by Redis or PostgreSQL.
 */

class Store {
  constructor() {
    // Track processed event IDs for deduplication
    this.processedEvents = new Set();

    // Idempotency key cache: key -> response
    this.idempotencyCache = new Map();

    // Raw events grouped by account_id
    this.eventsByAccount = new Map();

    // Aggregated signals per account_id
    this.aggregations = new Map();

    // Active OTP challenges: challenge_id -> challenge data
    this.challenges = new Map();

    // Rate limit tracking: key -> { count, windowStart }
    this.rateLimits = new Map();
  }

  hasEvent(eventId) {
    return this.processedEvents.has(eventId);
  }

  addEvent(event) {
    if (this.processedEvents.has(event.event_id)) {
      return false; // duplicate
    }
    this.processedEvents.add(event.event_id);

    const accountId = event.account_id;
    if (!this.eventsByAccount.has(accountId)) {
      this.eventsByAccount.set(accountId, []);
    }
    this.eventsByAccount.get(accountId).push(event);

    this.updateAggregation(accountId, event);
    return true;
  }

  updateAggregation(accountId, event) {
    if (!this.aggregations.has(accountId)) {
      this.aggregations.set(accountId, {
        account_id: accountId,
        event_count: 0,
        sessions: new Set(),
        fingerprints: new Set(),
        screens: new Set(),
        ip_prefixes: new Set(),
        timezones: new Set(),
        locales: new Set(),
        first_seen: event.timestamp,
        last_seen: event.timestamp
      });
    }

    const agg = this.aggregations.get(accountId);
    agg.event_count += 1;
    agg.sessions.add(event.session_id);
    agg.fingerprints.add(event.device.fingerprint);

    if (event.device.screen) {
      agg.screens.add(event.device.screen);
    }
    if (event.device.timezone) {
      agg.timezones.add(event.device.timezone);
    }
    if (event.device.locale) {
      agg.locales.add(event.device.locale);
    }

    // Extract /24 prefix from IPv4
    const ipPrefix = this.extractIpPrefix(event.network.ip);
    if (ipPrefix) {
      agg.ip_prefixes.add(ipPrefix);
    }

    // Handle out-of-order timestamps
    const ts = event.timestamp;
    if (ts < agg.first_seen) agg.first_seen = ts;
    if (ts > agg.last_seen) agg.last_seen = ts;
  }

  extractIpPrefix(ip) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
    // For IPv6 or malformed, return the raw IP as its own prefix
    return ip;
  }

  getAggregation(accountId) {
    const agg = this.aggregations.get(accountId);
    if (!agg) return null;

    return {
      account_id: agg.account_id,
      event_count: agg.event_count,
      distinct_sessions: agg.sessions.size,
      distinct_fingerprints: agg.fingerprints.size,
      distinct_screens: agg.screens.size,
      distinct_ip_prefixes: agg.ip_prefixes.size,
      first_seen: agg.first_seen,
      last_seen: agg.last_seen
    };
  }

  getRawAggregation(accountId) {
    return this.aggregations.get(accountId) || null;
  }

  getEventsForAccount(accountId) {
    return this.eventsByAccount.get(accountId) || [];
  }

  // Challenge store methods
  setChallenge(challengeId, data) {
    this.challenges.set(challengeId, data);
  }

  getChallenge(challengeId) {
    return this.challenges.get(challengeId) || null;
  }

  deleteChallenge(challengeId) {
    this.challenges.delete(challengeId);
  }

  // Idempotency cache methods
  getIdempotencyResponse(key) {
    return this.idempotencyCache.get(key) || null;
  }

  setIdempotencyResponse(key, response) {
    this.idempotencyCache.set(key, response);
  }

  // Rate limit methods
  checkRateLimit(key, maxRequests, windowMs) {
    const now = Date.now();
    const entry = this.rateLimits.get(key);

    if (!entry || (now - entry.windowStart) >= windowMs) {
      this.rateLimits.set(key, { count: 1, windowStart: now });
      return {
        allowed: true,
        limit: maxRequests,
        remaining: maxRequests - 1,
        resetAt: Math.floor((now + windowMs) / 1000)
      };
    }

    entry.count += 1;
    const remaining = Math.max(0, maxRequests - entry.count);
    const resetAt = Math.floor((entry.windowStart + windowMs) / 1000);

    if (entry.count > maxRequests) {
      const retryAfter = Math.ceil((entry.windowStart + windowMs - now) / 1000);
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetAt,
        retryAfter
      };
    }

    return {
      allowed: true,
      limit: maxRequests,
      remaining,
      resetAt
    };
  }

  // Reset everything (useful for testing)
  reset() {
    this.processedEvents.clear();
    this.idempotencyCache.clear();
    this.eventsByAccount.clear();
    this.aggregations.clear();
    this.challenges.clear();
    this.rateLimits.clear();
  }
}

module.exports = new Store();
