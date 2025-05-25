// db.js
const mysql = require('mysql2');
require('dotenv').config(); // Make sure to install dotenv: npm install dotenv

// Create a MySQL connection pool
const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306, // Default MySQL port
  waitForConnections: true,
  connectionLimit: 10, // Adjust as per your expected load
  queueLimit: 0,       // Unlimited queue
  timezone: '+00:00',  // UTC timezone for connection (recommended)
  charset: 'utf8mb4',  // For full Unicode support including emojis
  dateStrings: true    // Keep DATE, DATETIME, TIMESTAMP as strings
});

// Event listener for asynchronous errors on the pool
db.on('error', (err) => {
  console.error('❌ MySQL Pool Error Event:', err);
  // You might want to add more specific error handling or alerting here
  // if critical pool errors occur (though rare with a stable DB).
});

// Custom promisified query method for async/await
// This structure is used by your orders.js: const [result] = await db.promise().query(sql, values);
db.promise = () => {
  return {
    query: (sql, values) => {
      return new Promise((resolve, reject) => {
        // Get a connection from the pool
        db.getConnection((err, connection) => {
          if (err) {
            console.error('❌ DB Error: Failed to get connection from pool:', err.message);
            console.error(err.stack);
            return reject(err); // Reject if cannot get a connection
          }

          // Execute the query with the obtained connection
          connection.query(sql, values, (queryError, results, fields) => {
            connection.release(); // Always release the connection back to the pool

            if (queryError) {
              console.error('❌ DB Error: SQL query execution failed.');
              console.error('SQL Error Message:', queryError.message);
              console.error('SQL Error Code:', queryError.code);
              console.error('SQL Statement:', queryError.sql); // mysql2 often includes the SQL in the error object
              // console.error('Query Values:', values); // Be cautious logging values in production if they contain sensitive data
              console.error(queryError.stack);
              return reject(queryError);
            }
            // For SELECT, results is an array of rows.
            // For INSERT/UPDATE/DELETE, results is an object (e.g., with insertId, affectedRows).
            resolve([results, fields]); // Resolve with results and fields, matching mysql2/promise structure
          });
        });
      });
    }
    // You could add other promisified methods like `beginTransaction`, `commit`, `rollback` here if needed
  };
};

// Optional: Test initial connection on application startup
const testInitialConnection = () => {
  db.getConnection((err, connection) => {
    if (err) {
      console.error('❌ DB Startup Error: Failed to get an initial MySQL connection from the pool.');
      console.error('Error Message:', err.message);
      console.error('Error Code:', err.code);
      // Advise based on common errors
      if (err.code === 'PROTOCOL_CONNECTION_LOST') {
        console.error('Advice: The server closed the connection. Check server status, network, or wait_timeout settings.');
      } else if (err.code === 'ECONNREFUSED') {
        console.error('Advice: Connection refused. Ensure the database server is running and accessible on the configured host/port.');
      } else if (err.code === 'ER_ACCESS_DENIED_ERROR') {
        console.error('Advice: Access denied for the configured user/password. Check your database credentials.');
      } else if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') {
        console.error('Advice: DNS lookup failed for the DB_HOST. Ensure the hostname is correct and DNS is resolving.');
      }
      // You might want to exit the application if the DB connection is critical for startup
      // process.exit(1);
      return;
    }
    console.log(`✅ Successfully connected to MySQL database "${process.env.DB_NAME}" on ${process.env.DB_HOST} via connection pool!`);
    connection.release(); // Release the connection back to the pool
  });
};

// Call the test connection function when the module loads
testInitialConnection();

module.exports = db; // Export the pool instance (with the added .promise() method)