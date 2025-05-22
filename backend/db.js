// db.js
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
  timezone: '+00:00', // UTC timezone
  charset: 'utf8mb4',
  dateStrings: true // Keep dates as strings to avoid timezone issues with JS Date objects
});

// Connection error handling for the pool
db.on('error', (err) => {
  console.error('❌ MySQL Pool Error:', err);
  // Specific errors can be handled here if needed, e.g., for critical pool failures
});

// Promisified query method for async/await
// Note: For more idiomatic promise usage with mysql2, consider using:
// const pool = mysql.createPool(...).promise();
// Then you can do: const [rows] = await pool.query(...);
db.promise = () => {
  return {
    query: (sql, values) => {
      return new Promise((resolve, reject) => {
        db.query(sql, values, (err, results, fields) => { // Include fields if needed
          if (err) {
            console.error('❌ SQL Error in promise query:', err.message, 'SQL:', sql, 'Values:', values);
            return reject(err);
          }
          // For SELECT, results is an array of rows.
          // For INSERT/UPDATE/DELETE, results is an object (e.g., with insertId, affectedRows).
          resolve([results, fields]); // Resolve with both results and fields
        });
      });
    }
  };
};

// Test initial connection (optional, but good for startup diagnostics)
const testConnection = () => {
  db.getConnection((err, connection) => {
    if (err) {
      console.error('❌ Failed to get initial MySQL connection:', err.message);
      // Implement more robust retry logic if this is a common issue during startup
      if (err.code === 'PROTOCOL_CONNECTION_LOST' || err.code === 'ECONNREFUSED' || err.code === 'ER_ACCESS_DENIED_ERROR') {
        console.log('DB connection failed. Please check credentials and DB server status.');
      }
      return;
    }
    console.log('✅ Connected to MySQL database via pool!');
    connection.release();
  });
};

testConnection();

module.exports = db;