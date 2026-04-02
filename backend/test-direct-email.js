require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

const mailOptions = {
  from: `Brahmin Foods <${process.env.EMAIL_USER}>`,
  to: process.env.ADMIN_EMAIL,
  subject: '🧪 DIRECT TEST EMAIL from Brahmin Foods',
  html: `
    <div style="font-family: Arial, sans-serif; padding: 20px; background: #f0f0f0;">
      <h2>🧪 Test Email - Direct Send</h2>
      <p><strong>This is a direct test email to verify email delivery.</strong></p>
      <p>If you received this, the email system is working!</p>
      <p>Timestamp: ${new Date().toISOString()}</p>
    </div>
  `
};

transporter.sendMail(mailOptions, (error, info) => {
  if (error) {
    console.error('❌ EMAIL SEND FAILED:', error.message);
    console.error('Full Error:', error);
  } else {
    console.log('✅ EMAIL SENT SUCCESSFULLY!');
    console.log('Message ID:', info.messageId);
    console.log('Response:', info.response);
    console.log('To:', process.env.ADMIN_EMAIL);
  }
});
