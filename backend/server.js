const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const webinarRoutes = require('./routes/webinar');
const ttsRoutes = require('./routes/tts');
const { pregenerateAllWebinars } = require('./services/narration');
const { getJwtSecretProblem } = require('./utils/auth');
const { logAudit } = require('./utils/logger');

const jwtSecretProblem = getJwtSecretProblem();
if (jwtSecretProblem) {
  console.error(`❌ Start abgebrochen: ${jwtSecretProblem}`);
  console.error('   Bitte einen zufälligen Wert setzen, z. B. erzeugt mit: openssl rand -hex 32');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// Trust proxy when behind reverse proxy (e.g., Caddy, Nginx, Traefik)
// Set to 1 to trust only the first proxy
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  contentSecurityPolicy: false, // Disable for Reveal.js and inline scripts
}));
app.use(cors());

// Rate limiting
// A whole group often takes part from the same Wi-Fi and therefore shares one IP address.
const createLimiter = options => rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  message: { error: 'Zu viele Anfragen von dieser IP-Adresse. Bitte versuchen Sie es später erneut.' },
  // Disable strict trust proxy validation - we handle proxy trust via app.set('trust proxy', 1)
  validate: { trustProxy: false },
  ...options
});
const AUDIO_PATH = /^\/webinar\/[^/]+\/audio\/\d+\/?$/;
const isAudioRequest = req => AUDIO_PATH.test(req.path);

// Only failed attempts count, so that regular logins are never locked out
app.use('/api/auth', createLimiter({ max: 10, skipSuccessfulRequests: true }));
app.use('/api/', createLimiter({ max: 3000, skip: req => !isAudioRequest(req) }));
app.use('/api/', createLimiter({ max: 1000, skip: isAudioRequest }));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Static files
app.use('/assets', express.static(path.join(__dirname, '../assets')));
// Only the images shown on slides are public, not the uploaded presentations
app.use('/uploads', (req, res, next) => {
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(req.path)) return next();
  res.status(404).json({ error: 'Datei nicht gefunden' });
}, express.static(process.env.UPLOADS_DIR || path.join(__dirname, '../uploads')));
app.use(express.static(path.join(__dirname, '../public')));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/webinar', webinarRoutes);
app.use('/api/tts', ttsRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handling middleware
app.use((err, req, res, next) => {
  logAudit('ERROR', req.ip, `${err.message}`, { stack: err.stack });
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: err.message || 'Interner Serverfehler',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Webinar Platform läuft auf Port ${PORT}`);
  console.log(`📁 Datenverzeichnis: ${process.env.DATA_DIR || './data'}`);
  logAudit('SYSTEM', 'localhost', 'Server gestartet');
  pregenerateAllWebinars();
});

// Graceful shutdown handling
let isShuttingDown = false;
const gracefulShutdown = (signal) => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  
  console.log(`\n${signal} empfangen. Beginne graceful shutdown...`);
  logAudit('SYSTEM', 'localhost', `Server shutdown initiiert (${signal})`);
  
  // Force shutdown after 10 seconds
  const forceShutdownTimer = setTimeout(() => {
    console.error('⚠️  Graceful shutdown timeout - Erzwinge Beendigung');
    process.exit(1);
  }, 10000);

  server.close(() => {
    clearTimeout(forceShutdownTimer);
    console.log('✅ Server erfolgreich heruntergefahren');
    logAudit('SYSTEM', 'localhost', 'Server erfolgreich heruntergefahren');
    process.exit(0);
  });
};

// Handle shutdown signals
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;
