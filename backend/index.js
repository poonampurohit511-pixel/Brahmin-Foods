// index.js
require('dotenv').config();
const path = require('path');
const express = require('express');
const compression = require('compression');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const cors = require('cors');
const morgan = require('morgan');
const Razorpay = require('razorpay');

const db = require('./db'); // Use shared MySQL pool from db.js
const adminRouter = require('./routes/admin');
const ordersRouter = require('./routes/orders');
const catalogRouter = require('./routes/catalog');
const { ensureCatalogTables } = require('./services/catalog');

// Initialize email service on startup
console.log('\n🚀 Loading Email Service at Startup...');
const emailService = require('./services/email');
console.log('✅ Email Service loaded\n');


const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';

// Razorpay instance
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Session store
const sessionStore = new MySQLStore({
  clearExpired: true,
  checkExpirationInterval: 900000, // 15 minutes
  expiration: 86400000, // 24 hours
  createDatabaseTable: true,
  schema: {
    tableName: 'sessions',
    columnNames: {
      session_id: 'session_id',
      expires: 'expires',
      data: 'data'
    }
  }
}, db); // Pass the pool directly

sessionStore.on('error', function(error) {
  console.error('❌ MySQL Session Store Error:', error);
});

// CORS setup
const allowedOrigins = [
  'http://localhost:8080', // For local Vue/React dev server
  'http://127.0.0.1:8080',
  'http://localhost:' + PORT, // For serving static frontend from same origin
  'http://127.0.0.1:' + PORT,
  'https://www.brahminfoods.in',
  'https://brahminfoods-website.onrender.com',
  'https://brahminfoods-website-production.up.railway.app',
  'https://brahminfoods.in' // Ensure consistent use with/without www
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.warn('🚫 CORS: Origin not allowed:', origin);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions)); // Pre-flight requests

// ⚡ PERFORMANCE: Enable gzip compression
app.use(compression({
  level: 6,
  threshold: 1024, // Only compress responses larger than 1KB
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  }
}));

// Middleware
app.set('trust proxy', 1); // For environments like Render/Railway behind a proxy
app.use(express.json({ limit: '10mb' })); // Increased limit for potentially large item lists
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(morgan(NODE_ENV === 'development' ? 'dev' : 'combined'));

app.use(session({
  name: 'sid', // Session ID cookie name
  secret: process.env.SESSION_SECRET || 'a_very_strong_and_long_random_secret_key',
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  proxy: true, // Required if running behind a proxy (like Render, Heroku) for secure cookies
  cookie: {
    httpOnly: true,
    secure: NODE_ENV === 'production', // True if HTTPS
    sameSite: NODE_ENV === 'production' ? 'none' : 'lax', // 'none' for cross-site, 'lax' for same-site
    maxAge: 1000 * 60 * 60 * 24, // 24 hours
    // Domain should be set for 'none' to work correctly in production if frontend is on a subdomain
    domain: NODE_ENV === 'production' ? '.brahminfoods.in' : undefined // Note the leading dot
  }
}));

// ⚡ PERFORMANCE: Cache control for static assets
app.use((req, res, next) => {
  if (/\.(jpg|jpeg|png|gif|css|js|json|ico|webp|woff|woff2)$/i.test(req.path)) {
    res.set('Cache-Control', 'public, max-age=86400'); // 24 hours for assets
  } else if (/\.(html)$/i.test(req.path)) {
    res.set('Cache-Control', 'public, max-age=3600'); // 1 hour for HTML
  }
  next();
});

// Routes
ensureCatalogTables().catch((error) => {
  console.error('Catalog table setup failed:', error.message);
});

app.use('/api', catalogRouter);
app.use('/api/admin', adminRouter);
app.use('/api/orders', ordersRouter);

// ✅ NEW: Endpoint to provide public configuration like Razorpay Key ID
app.get('/api/config', (req, res) => {
  res.json({
    razorpayKeyId: process.env.RAZORPAY_KEY_ID
  });
});

// Static frontend
app.use(express.static(path.join(__dirname, './frontend')));

// Admin is intentionally only exposed through /admin routes.
app.get('/admin.html', (req, res) => {
  res.redirect(301, '/admin');
});
app.get(['/admin', '/admin/login', '/admin/dashboard', '/admin/*'], (req, res) => {
  res.sendFile(path.join(__dirname, './frontend/admin/index.html'));
});

// Health check
app.get('/health', (req, res) => {
  db.query('SELECT 1 AS test', (err, results) => {
    if (err) {
      console.error('💀 Health Check DB Error:', err.message);
      return res.status(500).json({ status: '🔴 DB connection failed' });
    }
    res.json({
      status: '🟢 OK',
      timestamp: new Date().toISOString(),
      environment: NODE_ENV,
      razorpay: !!(razorpay && razorpay.key_id) ? '🟢 Connected' : '🔴 Disconnected or Not Configured'
    });
  });
});

// Homepage - Serve menu.html as the main entry point for the frontend
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, './frontend/menu.html'));
});

app.get('/checkout.html', (req, res) => {
  res.sendFile(path.join(__dirname, './frontend/checkout.html'));
});
// Add other HTML files if they should be directly accessible
// app.get('/cart.html', (req, res) => {
//   res.sendFile(path.join(__dirname, './frontend/cart.html'));
// });
// app.get('/order_confirmation.html', (req, res) => {
//   res.sendFile(path.join(__dirname, './frontend/order_confirmation.html'));
// });


// 404 handler
app.use((req, res, next) => {
  res.status(404).sendFile(path.join(__dirname, './frontend/404.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('❌ Unhandled Server Error:', err.stack);
  res.status(err.status || 500).json({
    error: 'Internal Server Error',
    message: err.message // Provide more detail in development
  });
});




// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server running in ${NODE_ENV} mode on port ${PORT}`);
  console.log(`🔗 Listening on 0.0.0.0:${PORT}`);
  console.log(`🔑 MySQL Host: ${process.env.DB_HOST}`);
  console.log(`💳 Razorpay Key ID: ${razorpay && razorpay.key_id ? razorpay.key_id.substring(0,10) + '...' : 'Not configured'}`);
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === 'strong_secret_here' || process.env.SESSION_SECRET.length < 32) {
    console.warn('⚠️ WARNING: SESSION_SECRET is weak or not set. Please set a strong, random secret in your .env file for production.');
  }
});

let isShuttingDown = false;
const shutdown = (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`🛑 Received ${signal}. Gracefully shutting down server...`);

  server.close(() => {
    console.log('✅ HTTP server closed. Exiting process.');
    process.exit(0);
  });

  setTimeout(() => {
    console.error('❌ Forced shutdown after timeout.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
