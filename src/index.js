const fs = require('fs');
const path = require('path');

// Auto-create .env from .env.example if missing so the project works on first run
const envPath = path.join(__dirname, '..', '.env');
const examplePath = path.join(__dirname, '..', '.env.example');
if (!fs.existsSync(envPath) && fs.existsSync(examplePath)) {
  fs.copyFileSync(examplePath, envPath);
}

require('dotenv').config();

const app = require('./app');

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
  console.log(`Trust Signals API running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
});
