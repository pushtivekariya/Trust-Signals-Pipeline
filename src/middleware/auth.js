/**
 * Authentication middleware.
 * Validates the X-API-Key header against the configured key.
 */

function authenticate(req, res, next) {
  const apiKey = req.headers['x-api-key'];

  if (!apiKey) {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'Missing X-API-Key header'
    });
  }

  if (apiKey !== process.env.INGEST_API_KEY) {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'Invalid API key'
    });
  }

  // Attach the API key to the request for rate limiting
  req.apiKey = apiKey;
  next();
}

module.exports = { authenticate };
