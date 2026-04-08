# Written Answers

## Question 1: False Positives

**Likely legitimate explanations:**

The pattern of 3 IP prefixes, 2 screen resolutions, and 2 timezones in 24 hours is consistent with several common scenarios. A remote worker using a laptop at home on residential internet, at a coffee shop on a different network, and tethered to their phone on a cellular network would produce 3 IP prefixes from a single device. The 2 screen resolutions likely mean the same laptop connected to an external monitor at one location (reporting the monitor resolution) and used standalone at another. The 2 timezones could be a day trip across a timezone boundary or even a VPN that routes through a different region.

**Reducing false positives without weakening detection:**

The most effective change is to weight signal combinations rather than individual signals. Multiple IPs alone is weak evidence. Multiple IPs combined with multiple fingerprints combined with concurrent sessions from different locations is strong evidence. My implementation already applies context modifiers for this purpose. When a single fingerprint appears across multiple IPs or timezones, the system reduces the IP and timezone factor scores by 70 percent because device consistency strongly suggests one person moving between locations rather than multiple people sharing an account.

I would also introduce a cool-down mechanism so that once a user passes a challenge successfully, their account enters a trusted state for a configurable period. Repeatedly challenging a legitimate user who already verified their identity creates friction without security value.

**Additional data I would want:**

First, I would want login session metadata including the user agent string and browser version. A single user typically has a consistent user agent across sessions even when their IP changes. Second, behavioral signals like typing cadence, scroll patterns, and feature usage sequences. Two different people using the same account tend to navigate differently even when their device fingerprints match. Third, geographic IP resolution at the city level. Seeing the same fingerprint in New York at 8am and in Chicago at 2pm is plausible travel. Seeing it in New York at 8am and Tokyo at 8:15am is not.

---

## Question 2: Adversarial Evasion

**Evasion techniques:**

**Technique 1: Shared VPN exit node.** All five sharers connect through the same VPN server so every session originates from the same IP prefix. If they also synchronize their browser timezone and locale settings, the system sees one IP, one timezone, and one locale across all sessions.

**Mitigation:** Track session concurrency more aggressively. Even if all signals look identical, five simultaneous active sessions from the same fingerprint is suspicious because one person rarely has five browser tabs maintaining active sessions at the same time. I would add a concurrent active session counter as a standalone signal that is hard to disguise.

**Technique 2: Fingerprint spoofing.** Each sharer uses a browser extension or modified browser that reports the same device fingerprint, screen resolution, and locale as the original account holder. This makes every session look like the same device.

**Mitigation:** Move beyond client-reported fingerprints to server-side fingerprinting based on TCP/IP stack characteristics, TLS handshake patterns, and HTTP header ordering. These are harder to spoof because they depend on the operating system and network stack rather than browser settings. Also introduce canvas and WebGL fingerprinting at the frontend SDK level which captures GPU-specific rendering differences that extensions cannot easily fake.

**Technique 3: Sequential usage.** Instead of using the account simultaneously, sharers coordinate so only one person uses it at a time. They pass the account in shifts like a timeshare. This eliminates session overlap entirely.

**Mitigation:** Track usage pattern consistency. A single user tends to have predictable active hours and session durations. An account that is active 20 hours per day with shifting usage patterns across the week likely has multiple users even without concurrent sessions. This requires behavioral analysis over weeks rather than real-time signal detection.

**Fundamental limits of heuristics:**

Yes, there is a hard limit. Heuristic-based detection works by measuring observable surface signals. A sufficiently motivated adversary who controls the client environment can spoof every surface signal we measure. Each new heuristic creates an arms race where the adversary adapts and we add another signal.

To move beyond this ceiling you need two things. First, machine learning models trained on behavioral patterns that are expensive for adversaries to replicate because they require matching the genuine user's behavior over time rather than just matching a fingerprint at a point in time. Second, server-side attestation or device binding where the service issues a cryptographic token to a verified device and subsequent sessions must present that token. This shifts the trust anchor from observable signals to a persistent credential that cannot be shared without also sharing the private key.

---

## Question 3: Scaling to Production

**First 3 architectural changes:**

**1. Message queue in front of ingestion.** Replace direct HTTP ingestion with Apache Kafka or Amazon SQS as a buffer. The API endpoint publishes events to a topic and returns 200 immediately. Separate consumer workers pull events from the queue at a sustainable pace. This decouples ingestion throughput from processing throughput and absorbs traffic spikes without dropping events.

**2. Replace in-memory storage with Redis and PostgreSQL.** Redis handles hot data: rate limit counters, active challenge state, recent event deduplication (using a Bloom filter or Redis SET with TTL), and current aggregation windows. PostgreSQL stores the durable event log and historical aggregations. This split gives sub-millisecond reads for real-time decisions while maintaining a complete audit trail.

**3. Horizontal scaling behind a load balancer.** Run multiple stateless API instances behind an application load balancer. Since all state lives in Redis and PostgreSQL, any instance can handle any request. Use health checks to remove unhealthy instances automatically.

**Handling aggregation and risk scoring at scale:**

Aggregation moves from synchronous per-request computation to a stream processing pipeline. Kafka consumers update per-account aggregations in Redis using atomic increment operations (HINCRBY for counters, SADD for distinct value sets). Risk scores can be computed on-demand when queried (reading pre-aggregated data from Redis) or pre-computed periodically by a background worker and cached.

Hot spots emerge when a small number of accounts generate most of the traffic. To avoid this, partition Kafka topics by account_id so each consumer handles a subset of accounts. Use Redis Cluster with consistent hashing so hot accounts are distributed across shards rather than concentrated on one node.

**New failure modes and monitoring:**

**Queue backpressure:** If consumers fall behind, the queue grows. Monitor consumer lag per partition and alert when lag exceeds a threshold (for example 10 seconds of delay). Auto-scale consumer instances based on lag.

**Redis memory exhaustion:** With 10,000 events per second the deduplication set grows fast. Implement TTL-based expiry on event IDs (24 hours is sufficient for deduplication) and monitor Redis memory usage with alerts at 70 percent and 85 percent capacity.

**Database connection pool exhaustion:** Under sustained load, PostgreSQL connection pools can saturate. Monitor active connections versus pool size and use PgBouncer as a connection pooler to multiplex application connections.

**Cascading failure:** If Redis goes down, rate limiting and challenge verification fail simultaneously. Implement circuit breakers so that when Redis is unavailable the service degrades gracefully by allowing requests through without rate limiting rather than returning 500 errors for every request. Monitor Redis availability and failover time.

Key metrics to track: p50 and p99 ingestion latency, event processing throughput, consumer lag, Redis memory and connection count, PostgreSQL query latency and connection pool utilization, error rates by endpoint, and challenge success rate as a proxy for false positive impact.
