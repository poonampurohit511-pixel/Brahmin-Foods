const mysql = require('mysql2');
require('dotenv').config();

// Create a MySQL connection pool
const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: '+00:00',
  charset: 'utf8mb4'
});

// Connection error handling
db.on('error', (err) => {
  console.error('❌ MySQL connection error:', err);
  if (err.code === 'PROTOCOL_CONNECTION_LOST') {
    console.log('Attempting to reconnect to MySQL...');
  }
});

// Connection retry logic
const reconnectDelay = 5000; // 5 seconds
const maxRetries = 5;
let retryCount = 0;

const testConnection = () => {
  db.getConnection((err, connection) => {
    if (err) {
      console.error(`❌ MySQL connection attempt ${retryCount + 1}/${maxRetries} failed`);
      if (retryCount < maxRetries) {
        retryCount++;
        setTimeout(testConnection, reconnectDelay);
      } else {
        console.error('❌ Maximum connection retries reached');
      }
      return;
    }
    console.log('✅ Connected to MySQL database!');
    connection.release();
  });
};

// Initial connection test
testConnection();

// Promisified query method for async/await
db.promise = () => {
  return {
    query: (sql, values) => {
      return new Promise((resolve, reject) => {
        db.query(sql, values, (err, results) => {
          if (err) return reject(err);
          resolve([results]);
        });
      });
    }
  };
};

module.exports = db;