# Design Document

## Architecture Overview

The system is a single Node.js process running an Express HTTP server. All state lives in memory for this exercise. The architecture is organized into four layers that handle a request from ingestion through to action.

**Request flow:**

```
Client request
  -> Authentication middleware (validates X-API-Key)
  -> Rate limiter (sliding window per API key)
  -> Route handler (validates input, calls services)
  -> Service layer (store, risk scorer, challenge manager)
  -> JSON response
```

**Component responsibilities:**

- `src/app.js` defines all routes and wires middleware together.
- `src/store.js` owns in-memory state for events, aggregations, challenges, and rate limits. Every write goes through the store so there is one source of truth.
- `src/risk.js` contains the scoring engine. It reads from the store but never writes. This separation means we can swap the scoring logic without touching ingestion.
- `src/challenge.js` manages OTP lifecycle. It generates codes, tracks attempts, and handles expiry.
- `src/middleware/auth.js` and `src/middleware/rateLimit.js` run before route handlers and can reject requests early.
- `src/validation.js` checks event schemas before they enter the store.

This separation matters because each concern can be tested, replaced, or scaled independently. The risk scorer does not know about HTTP. The store does not know about scoring. The challenge flow does not know about events.

---

## Risk Scoring Formula

### Approach

The score is a weighted sum of four independent factors, each normalized to the range 0.0 to 1.0. The final score is also clamped to this range.

```
risk_score = (fingerprint_factor * 0.35)
           + (ip_factor * 0.25)
           + (session_velocity_factor * 0.20)
           + (timezone_factor * 0.20)
```

### Factor Definitions

**fingerprint_factor (weight: 0.35)**

Measures how many distinct device fingerprints are associated with the account. This carries the highest weight because a unique fingerprint represents a distinct physical device. Legitimate users rarely have more than 2 to 3 devices.

| Distinct fingerprints | Raw score |
|----------------------|-----------|
| 1                    | 0.0       |
| 2                    | 0.25      |
| 3                    | 0.50      |
| 4                    | 0.75      |
| 5+                   | 1.0       |

**ip_factor (weight: 0.25)**

Measures how many distinct /24 IP prefixes appear. Weighted lower than fingerprints because IPs change for legitimate reasons such as VPN usage, mobile networks, and travel.

| Distinct /24 prefixes | Raw score |
|----------------------|-----------|
| 1                    | 0.0       |
| 2                    | 0.15      |
| 3                    | 0.35      |
| 4                    | 0.60      |
| 5+                   | 1.0       |

**session_velocity_factor (weight: 0.20)**

Measures the maximum number of sessions that overlap in time. Two sessions from two cities running simultaneously is strong evidence of sharing because one person cannot be in two places at once.

The system detects overlap by building a timeline of session start and end times (with a 30-minute idle buffer) and counting the peak concurrency using a sweep line algorithm.

| Max concurrent sessions | Raw score |
|------------------------|-----------|
| 1                      | 0.0       |
| 2                      | 0.10      |
| 3                      | 0.30      |
| 4                      | 0.55      |
| 5                      | 0.80      |
| 6+                     | 1.0       |

**timezone_factor (weight: 0.20)**

Measures how many distinct IANA timezones appear across sessions. Multiple timezones suggest geographically distributed usage but can also indicate legitimate travel.

| Distinct timezones | Raw score |
|-------------------|-----------|
| 1                 | 0.0       |
| 2                 | 0.25      |
| 3                 | 0.55      |
| 4                 | 0.80      |
| 5+                | 1.0       |

### Context Modifiers

Raw scores alone produce false positives for common legitimate scenarios. Two modifiers address the most important edge cases.

**Same-IP household modifier:** If all fingerprints share a single /24 IP prefix, the account likely belongs to a family using multiple devices on one home network. The fingerprint factor is multiplied by 0.4 to reduce its impact.

Rationale: Real account sharing involves devices on different networks. Multiple devices on the same network is normal household behavior.

**Same-fingerprint travel modifier:** If there is only one fingerprint but multiple IP prefixes or timezones, this looks like a single person traveling or using a VPN. The IP factor and timezone factor are each multiplied by 0.3.

Rationale: A traveler carries the same laptop to different countries. The fingerprint staying constant is strong evidence against sharing even though the location signals change.

### Recommendation Thresholds

| Score range | Recommendation |
|------------|----------------|
| 0.0 to 0.34 | allow        |
| 0.35 to 0.74 | challenge   |
| 0.75 to 1.0 | block        |

### Results Against Fixture Data

| Account        | Score | Rec.    | Why                                          |
|---------------|-------|---------|----------------------------------------------|
| user_alice    | 0.00  | allow   | 1 device, 1 IP, 1 timezone                  |
| user_bob      | 0.00  | allow   | 1 device, 1 IP, 1 timezone                  |
| user_shared   | 0.86  | block   | 5 devices, 5 IPs, 5 timezones, concurrent   |
| user_traveler | 0.03  | allow   | Same device across locations, travel modifier |
| user_vpn      | 0.04  | allow   | Same device, rotating IPs, travel modifier   |
| user_family   | 0.13  | allow   | 3 devices on same IP, household modifier     |
| user_chaos    | 0.02  | allow   | 1 device, duplicates handled correctly       |

---

## Security Considerations

### API Key Authentication

Every endpoint except /health requires a valid X-API-Key header. The key is loaded from environment variables and never hardcoded or logged. In production this would integrate with a key management service that supports key rotation and per-client keys.

### OTP Security

- Codes are generated using `crypto.randomInt` which uses the OS cryptographic random number generator. This avoids modulo bias that `Math.random` would introduce.
- Codes expire after 5 minutes. After expiry the challenge is invalidated and cannot be retried.
- Maximum 3 verification attempts per challenge. After 3 failures the challenge is permanently invalidated.
- Code comparison uses `crypto.timingSafeEqual` to prevent timing side-channel attacks. A naive string comparison could leak information about how many digits are correct based on response time.
- Challenge IDs are generated using `crypto.randomBytes(12)` making them unguessable.

### Rate Limiting

- Event ingestion: 100 requests per minute per API key.
- Challenge endpoints: 20 requests per minute per API key.
- All rate-limited responses include standard headers (X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset).
- 429 responses include a Retry-After header telling the client how long to wait.
- The rate limiter uses a sliding window counter stored in memory. In production this would use Redis to support distributed rate limiting across multiple service instances.

### Input Validation

- Every event is validated against the expected schema before processing.
- Batch size is capped at 100 events per request to prevent memory abuse.
- Request body size is limited to 1MB at the Express level.
- OTP codes are validated against a strict 6-digit pattern before comparison.

---

## Tradeoffs and What I Would Do With More Time

**In-memory storage vs persistent storage.** The current implementation loses all state on restart. With more time I would add Redis for hot data (rate limits, active challenges, recent aggregations) and PostgreSQL for event history and long-term aggregations.

**Time-windowed aggregations.** The current system aggregates signals across all time. A real system should use rolling windows (24 hours, 7 days) because a user who traveled last month should not still have an elevated risk score today.

**Per-account rate limiting on challenges.** Currently rate limits are per API key. An attacker could spam OTP challenges for a specific account to lock out a legitimate user. I would add per-account limits on challenge creation.

**Richer session velocity scoring.** The current overlap detection uses a simple sweep algorithm. With more time I would also consider the geographic distance between concurrent sessions. Two sessions from the same city are less suspicious than two sessions from different continents.

**Audit logging.** Every risk decision and challenge attempt should be logged with full context for compliance and debugging. The current implementation only logs OTP codes to stdout.

**Configurable weights.** The risk scoring weights are hardcoded. In production these should be configurable per publisher client because different products have different tolerance for false positives versus false negatives.

---

## Failure Modes

**Server crash with in-memory state.** All data is lost. Mitigation in production: persistent storage plus periodic snapshots.

**Clock skew between publisher and our service.** Events carry publisher timestamps but expiry and rate limiting use server time. If clocks diverge significantly, OTP expiry and time-based aggregations could behave unexpectedly. Mitigation: validate that event timestamps are within a reasonable window of server time and reject events with timestamps too far in the future.

**Memory growth under sustained load.** The event store and deduplication set grow without bounds. Mitigation: implement TTL-based eviction for old events and processed event IDs. For this exercise the data volume is small enough that this is not a practical concern.

**Race conditions on challenge verification.** In a multi-process deployment, two concurrent verify requests could both read attempts_remaining as 1 and both succeed. Mitigation: use atomic operations in Redis or database-level locking for challenge state transitions.
