// index.js
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const cors = require('cors');
const morgan = require('morgan');
const Razorpay = require('razorpay');

const db = require('./db'); // This will now be the promise-enabled pool
const adminRouter = require('./routes/admin');
const ordersRouter = require('./routes/orders');

const app = express();
const PORT = process.env.PORT || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';

// Razorpay instance
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Session store options
const sessionStoreOptions = {
  clearExpired: true,
  checkExpirationInterval: 900000, // 15 minutes
  expiration: 86400000, // 24 hours
  createDatabaseTable: true, // Set to false if table already exists and managed
  schema: {
    tableName: 'sessions', // Make sure this table exists in your DB
    columnNames: {
      session_id: 'session_id',
      expires: 'expires',
      data: 'data'
    }
  }
};
// Pass the db connection (pool) to MySQLStore.
// express-mysql-session can handle both callback and promise-based mysql2 pools.
const sessionStore = new MySQLStore(sessionStoreOptions, db); 

sessionStore.on('error', function(error) {
  console.error('❌ MySQL Session Store Error:', error);
});

// CORS setup
const allowedOrigins = [
  'http://localhost:8080', 'http://127.0.0.1:8080',
  'http://localhost:' + PORT, 'http://127.0.0.1:' + PORT,
  'https://www.brahminfoods.in', 'https://brahminfoods.in', // Added both www and non-www
  'https://brahminfoods-website.onrender.com',
  'https://brahminfoods-website-production.up.railway.app'
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.warn('🚫 CORS: Origin not allowed:', origin);
      callback(new Error('Not allowed by CORS: ' + origin));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions)); // Pre-flight requests

// Middleware
app.set('trust proxy', 1); 
app.use(express.json({ limit: '10mb' })); 
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(morgan(NODE_ENV === 'development' ? 'dev' : 'combined'));

app.use(session({
  name: 'sid', 
  secret: process.env.SESSION_SECRET || 'fallback_super_secret_key_for_dev_only',
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  proxy: NODE_ENV === 'production', // True if running behind a proxy
  cookie: {
    httpOnly: true,
    secure: NODE_ENV === 'production', 
    sameSite: NODE_ENV === 'production' ? 'none' : 'lax', 
    maxAge: 1000 * 60 * 60 * 24, // 24 hours
    domain: NODE_ENV === 'production' ? '.brahminfoods.in' : undefined
  }
}));

// Routes
app.use('/api/admin', adminRouter);
app.use('/api/orders', ordersRouter);

app.get('/api/config', (req, res) => {
  if (!process.env.RAZORPAY_KEY_ID) {
    console.error("RAZORPAY_KEY_ID is not configured in .env for /api/config");
    return res.status(500).json({ error: "Payment gateway key is not configured on the server." });
  }
  res.json({
    razorpayKeyId: process.env.RAZORPAY_KEY_ID
  });
});

// Static frontend (assuming your frontend is in a 'frontend' or 'public' directory)
const staticFrontendPath = path.join(__dirname, 'public'); // Change 'public' if your frontend is in 'frontend'
console.log(`Serving static files from: ${staticFrontendPath}`);
app.use(express.static(staticFrontendPath));


// Health check
app.get('/health', async (req, res) => { // Made async
  try {
    const [results] = await db.query('SELECT 1 AS test'); // Used await
    res.json({
      status: '🟢 OK',
      timestamp: new Date().toISOString(),
      environment: NODE_ENV,
      database: results && results.length > 0 && results[0].test === 1 ? '🟢 Connected' : '🔴 Query Failed',
      razorpay: !!(razorpay && razorpay.key_id) ? '🟢 Configured' : '🔴 Not Configured'
    });
  } catch (err) {
    console.error('💀 Health Check DB Error:', err.message);
    return res.status(500).json({ status: '🔴 DB connection failed', error: err.message });
  }
});

// Serve main HTML files directly (adjust paths if your static folder is 'public')
const serveHtmlFile = (fileName) => (req, res) => {
    res.sendFile(path.join(staticFrontendPath, fileName));
};

app.get('/', serveHtmlFile('menu.html'));
app.get('/admin.html', serveHtmlFile('admin.html'));
app.get('/checkout.html', serveHtmlFile('checkout.html'));
app.get('/cart.html', serveHtmlFile('cart.html')); // Assuming you have these
app.get('/order_confirmation.html', serveHtmlFile('order_confirmation.html'));


// 404 handler - Should be after all other routes
app.use((req, res, next) => {
  // Check if the request is for an API route, if so, send JSON 404
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  // Otherwise, serve the 404 HTML page
  res.status(404).sendFile(path.join(staticFrontendPath, '404.html')); // Assuming you have 404.html
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('❌ Unhandled Server Error:', err.message);
  console.error(err.stack); // Log the full stack trace
  
  // If the error is from CORS
  if (err.message.startsWith('Not allowed by CORS')) {
    return res.status(403).json({ error: 'CORS Error', message: err.message });
  }
  
  res.status(err.status || 500).json({
    error: 'Internal Server Error',
    message: NODE_ENV === 'development' ? err.message : 'An unexpected error occurred.'
  });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server running in ${NODE_ENV} mode on port ${PORT}`);
  console.log(`🔗 Listening on http://localhost:${PORT} or your public IP`);
  console.log(`🔑 MySQL Host: ${process.env.DB_HOST}`);
  console.log(`💳 Razorpay Key ID: ${razorpay && razorpay.key_id ? razorpay.key_id.substring(0,10) + '...' : 'Not configured'}`);
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === 'fallback_super_secret_key_for_dev_only' || process.env.SESSION_SECRET.length < 32) {
    console.warn('⚠️ WARNING: SESSION_SECRET is weak or not set. Please set a strong, random secret in your .env file for production.');
  }
});