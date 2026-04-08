/**
 * Risk Scoring Engine
 *
 * Computes a transparent, explainable risk score between 0.0 and 1.0
 * based on aggregated account signals.
 *
 * Formula:
 *   risk_score = (fingerprint_factor * 0.35)
 *              + (ip_factor * 0.25)
 *              + (session_velocity_factor * 0.20)
 *              + (timezone_factor * 0.20)
 *
 * Each factor is independently scored from 0.0 to 1.0 based on
 * the number of distinct values observed for that dimension.
 *
 * A same-IP modifier reduces the fingerprint factor when multiple
 * devices share one IP prefix, suggesting a household rather than
 * distributed account sharing.
 *
 * A same-fingerprint modifier reduces the IP and timezone factors
 * when the device stays consistent across location changes,
 * suggesting travel rather than sharing.
 */

const store = require('./store');

// Weights for each factor (must sum to 1.0)
const WEIGHTS = {
  fingerprint: 0.35,
  ip: 0.25,
  session_velocity: 0.20,
  timezone: 0.20
};

// Thresholds for recommendations
const THRESHOLDS = {
  challenge: 0.35,
  block: 0.75
};

/**
 * Maps a count of distinct values to a factor score.
 * Each dimension has its own curve because they carry
 * different amounts of signal.
 */
function countToScore(count, curve) {
  for (let i = curve.length - 1; i >= 0; i--) {
    if (count >= curve[i].min) return curve[i].score;
  }
  return 0.0;
}

const FINGERPRINT_CURVE = [
  { min: 1, score: 0.0 },
  { min: 2, score: 0.25 },
  { min: 3, score: 0.50 },
  { min: 4, score: 0.75 },
  { min: 5, score: 1.0 }
];

const IP_CURVE = [
  { min: 1, score: 0.0 },
  { min: 2, score: 0.15 },
  { min: 3, score: 0.35 },
  { min: 4, score: 0.60 },
  { min: 5, score: 1.0 }
];

const SESSION_CURVE = [
  { min: 1, score: 0.0 },
  { min: 2, score: 0.10 },
  { min: 3, score: 0.30 },
  { min: 4, score: 0.55 },
  { min: 5, score: 0.80 },
  { min: 6, score: 1.0 }
];

const TIMEZONE_CURVE = [
  { min: 1, score: 0.0 },
  { min: 2, score: 0.25 },
  { min: 3, score: 0.55 },
  { min: 4, score: 0.80 },
  { min: 5, score: 1.0 }
];

/**
 * Detect if concurrent sessions overlap in time.
 * Returns the max number of sessions that overlap within
 * a 1-hour window.
 */
function computeSessionVelocity(events) {
  if (events.length === 0) return 1;

  // Group events by session, find each session's time range
  const sessionRanges = new Map();
  for (const evt of events) {
    const sid = evt.session_id;
    const ts = new Date(evt.timestamp).getTime();
    if (!sessionRanges.has(sid)) {
      sessionRanges.set(sid, { start: ts, end: ts });
    } else {
      const range = sessionRanges.get(sid);
      if (ts < range.start) range.start = ts;
      if (ts > range.end) range.end = ts;
    }
  }

  const ranges = Array.from(sessionRanges.values());
  if (ranges.length <= 1) return 1;

  // Count max overlapping sessions using a sweep
  const points = [];
  for (const r of ranges) {
    // Extend each session end by 30 minutes to account for idle time
    points.push({ time: r.start, type: 'start' });
    points.push({ time: r.end + 30 * 60 * 1000, type: 'end' });
  }
  points.sort((a, b) => a.time - b.time || (a.type === 'start' ? -1 : 1));

  let maxConcurrent = 0;
  let current = 0;
  for (const p of points) {
    if (p.type === 'start') {
      current += 1;
      if (current > maxConcurrent) maxConcurrent = current;
    } else {
      current -= 1;
    }
  }

  return maxConcurrent;
}

/**
 * Compute the risk score for a given account.
 * Returns the full breakdown with factors and recommendation.
 */
function computeRisk(accountId) {
  const agg = store.getRawAggregation(accountId);
  if (!agg) return null;

  const events = store.getEventsForAccount(accountId);

  // Base factor scores
  let fingerprintScore = countToScore(agg.fingerprints.size, FINGERPRINT_CURVE);
  let ipScore = countToScore(agg.ip_prefixes.size, IP_CURVE);
  let timezoneScore = countToScore(agg.timezones.size, TIMEZONE_CURVE);

  const concurrentSessions = computeSessionVelocity(events);
  let sessionScore = countToScore(concurrentSessions, SESSION_CURVE);

  // Context modifiers that reduce false positives

  // If all fingerprints share a single IP prefix, this looks like a
  // household with multiple devices on one network, not remote sharing.
  // Reduce the fingerprint factor.
  if (agg.ip_prefixes.size === 1 && agg.fingerprints.size > 1) {
    fingerprintScore = fingerprintScore * 0.4;
  }

  // If there is only one fingerprint but multiple IPs or timezones,
  // this looks like travel or VPN usage, not sharing.
  // Reduce IP and timezone factors.
  if (agg.fingerprints.size === 1 && agg.ip_prefixes.size > 1) {
    ipScore = ipScore * 0.3;
    timezoneScore = timezoneScore * 0.3;
  }

  // Weighted sum
  const rawScore = (fingerprintScore * WEIGHTS.fingerprint)
    + (ipScore * WEIGHTS.ip)
    + (sessionScore * WEIGHTS.session_velocity)
    + (timezoneScore * WEIGHTS.timezone);

  const riskScore = Math.min(1.0, Math.max(0.0, parseFloat(rawScore.toFixed(4))));

  // Determine recommendation
  let recommendation = 'allow';
  if (riskScore >= THRESHOLDS.block) {
    recommendation = 'block';
  } else if (riskScore >= THRESHOLDS.challenge) {
    recommendation = 'challenge';
  }

  return {
    account_id: accountId,
    risk_score: parseFloat(riskScore.toFixed(2)),
    breakdown: {
      fingerprint_factor: parseFloat(fingerprintScore.toFixed(2)),
      ip_factor: parseFloat(ipScore.toFixed(2)),
      session_velocity_factor: parseFloat(sessionScore.toFixed(2)),
      timezone_factor: parseFloat(timezoneScore.toFixed(2))
    },
    recommendation
  };
}

module.exports = { computeRisk, THRESHOLDS, WEIGHTS };
