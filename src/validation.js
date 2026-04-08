/**
 * Validates incoming session events against the expected schema.
 * Returns { valid: boolean, errors: string[] }
 */

function validateEvent(event, index) {
  const errors = [];
  const prefix = `events[${index}]`;

  if (!event.event_id || typeof event.event_id !== 'string') {
    errors.push(`${prefix}: missing or invalid event_id`);
  }
  if (!event.account_id || typeof event.account_id !== 'string') {
    errors.push(`${prefix}: missing or invalid account_id`);
  }
  if (!event.session_id || typeof event.session_id !== 'string') {
    errors.push(`${prefix}: missing or invalid session_id`);
  }
  if (!event.timestamp || typeof event.timestamp !== 'string') {
    errors.push(`${prefix}: missing or invalid timestamp`);
  } else {
    const d = new Date(event.timestamp);
    if (isNaN(d.getTime())) {
      errors.push(`${prefix}: timestamp is not a valid ISO 8601 date`);
    }
  }

  if (!event.client || typeof event.client !== 'object') {
    errors.push(`${prefix}: missing client object`);
  } else if (!event.client.surface) {
    errors.push(`${prefix}: missing client.surface`);
  }

  if (!event.device || typeof event.device !== 'object') {
    errors.push(`${prefix}: missing device object`);
  } else if (!event.device.fingerprint) {
    errors.push(`${prefix}: missing device.fingerprint`);
  }

  if (!event.network || typeof event.network !== 'object') {
    errors.push(`${prefix}: missing network object`);
  } else if (!event.network.ip) {
    errors.push(`${prefix}: missing network.ip`);
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

function validateIngestRequest(body) {
  const errors = [];

  if (!body || !body.events) {
    return { valid: false, errors: ['Missing required field: events'] };
  }

  if (!Array.isArray(body.events)) {
    return { valid: false, errors: ['events must be an array'] };
  }

  if (body.events.length === 0) {
    return { valid: false, errors: ['events array must not be empty'] };
  }

  if (body.events.length > 100) {
    return { valid: false, errors: ['Batch size exceeds maximum of 100 events'] };
  }

  return { valid: true, errors };
}

module.exports = { validateEvent, validateIngestRequest };
