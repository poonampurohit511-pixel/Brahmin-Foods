require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// Test sending
transporter.verify((error, success) => {
  if (error) {
    console.error("❌ GMAIL CONNECTION FAILED:", error.message);
  } else {
    console.log("✅ GMAIL CONNECTION SUCCESSFUL");
    console.log("Sender Email:", process.env.EMAIL_USER);
    console.log("Recipient Email:", process.env.ADMIN_EMAIL);
  }
});
