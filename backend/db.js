// db.js
const mysql = require('mysql2/promise'); // Use the promise-wrapper
require('dotenv').config();

// Create a MySQL connection pool that returns promises
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: '+00:00', // UTC timezone
  charset: 'utf8mb4',
  dateStrings: true // Keep dates as strings
});

// Connection error handling for the pool
pool.on('error', (err) => {
  console.error('❌ MySQL Pool Error:', err);
});

// Test initial connection (optional, but good for startup diagnostics)
const testConnection = async () => {
  try {
    const connection = await pool.getConnection(); // Use await as pool methods return promises
    console.log('✅ Connected to MySQL database via pool!');
    connection.release();
  } catch (err) {
    console.error('❌ Failed to get initial MySQL connection:', err.message);
    if (err.code === 'PROTOCOL_CONNECTION_LOST' || err.code === 'ECONNREFUSED' || err.code === 'ER_ACCESS_DENIED_ERROR') {
      console.log('DB connection failed. Please check credentials and DB server status.');
    }
  }
};

testConnection();

module.exports = pool; // Export the promise-enabled pool