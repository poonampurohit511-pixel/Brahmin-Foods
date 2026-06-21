const nodemailer = require('nodemailer');

const mailConfig = {
  host: process.env.MAILTRAP_HOST,
  port: Number(process.env.MAILTRAP_PORT || 2525),
  user: process.env.MAILTRAP_USER,
  pass: process.env.MAILTRAP_PASS,
  from: process.env.MAIL_FROM || 'Brahmin Foods <no-reply@brahminfoods.in>',
  adminTo: process.env.ADMIN_EMAIL
};

const transporter = nodemailer.createTransport({
  host: mailConfig.host,
  port: mailConfig.port, // Use configured port (587 for Mailtrap production)
  secure: false, // STARTTLS instead of SSL
  auth: mailConfig.user && mailConfig.pass ? {
    user: mailConfig.user,
    pass: mailConfig.pass
  } : undefined
});

console.log(`📧 Email Service Initialized:`);
console.log(`   Host: ${mailConfig.host}:${mailConfig.port}`);
console.log(`   User: ${mailConfig.user}`);
console.log(`   From: ${mailConfig.from}`);
console.log(`   Admin Email: ${mailConfig.adminTo}`);

// Verify transporter connection on startup with detailed logging
console.log(`🔍 Testing Mailtrap connection...`);
transporter.verify((error, success) => {
  if (error) {
    console.error(`❌ Mailtrap connection failed:`, error);
    console.error(`   Host: ${mailConfig.host}`);
    console.error(`   Port: ${mailConfig.port}`);
    console.error(`   User: ${mailConfig.user}`);
  } else {
    console.log(`✅ Mailtrap connection verified successfully`);
  }
});

// Also test a direct send to catch any initialization issues
setTimeout(() => {
  console.log(`🧪 Running diagnostic transporter test...`);
  transporter.sendMail({
    from: mailConfig.from,
    to: 'test@example.com',
    subject: 'Diagnostic Test',
    text: 'This is a diagnostic test to verify transporter is working'
  }, (err, info) => {
    if (err) {
      console.log(`📋 Diagnostic test error (expected):`, err.message);
    } else {
      console.log(`📋 Diagnostic test succeeded:`, info.messageId);
    }
  });
}, 1000);

const isMissingValue = (value) => !value || /^your_/i.test(String(value).trim());

const missingMailKeys = () => [
  ['MAILTRAP_HOST', mailConfig.host],
  ['MAILTRAP_USER', mailConfig.user],
  ['MAILTRAP_PASS', mailConfig.pass],
  ['ADMIN_EMAIL', mailConfig.adminTo]
].filter(([, value]) => isMissingValue(value)).map(([key]) => key);

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const sendMailSafe = async (message) => {
  const missing = missingMailKeys();
  if (missing.length) {
    console.error(`❌ EMAIL SKIPPED: Missing config: ${missing.join(', ')}`);
    console.error(`   MAILTRAP_HOST: ${mailConfig.host}`);
    console.error(`   MAILTRAP_USER: ${mailConfig.user}`);
    console.error(`   MAILTRAP_PASS: ${mailConfig.pass ? '***' : 'MISSING'}`);
    console.error(`   ADMIN_EMAIL: ${mailConfig.adminTo}`);
    return false;
  }
  try {
    // Split comma-separated emails into array if needed
    const recipientEmails = typeof message.to === 'string' 
      ? message.to.split(',').map(e => e.trim()).filter(e => e)
      : Array.isArray(message.to) ? message.to : [message.to];
    
    console.log(`📧 Attempting to send email...`);
    console.log(`   To: ${JSON.stringify(recipientEmails)}`);
    console.log(`   Subject: ${message.subject}`);
    console.log(`   From: ${mailConfig.from}`);
    console.log(`   Via: ${mailConfig.host}:${mailConfig.port}`);
    
    // Add timeout to prevent hanging
    const emailPromise = transporter.sendMail({ 
      from: mailConfig.from, 
      ...message, 
      to: recipientEmails.join(',') 
    });
    
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Email send timeout (30s)')), 30000)
    );
    
    const result = await Promise.race([emailPromise, timeoutPromise]);
    
    console.log(`✅ Email sent successfully!`);
    console.log(`   Message ID: ${result.messageId}`);
    console.log(`   Recipients: ${JSON.stringify(recipientEmails)}`);
    return true;
  } catch (err) {
    console.error(`❌ EMAIL SEND FAILED: ${err.message}`);
    console.error(`   Error Code: ${err.code}`);
    console.error(`   Error Details:`, err);
    console.error(err.stack);
    throw err; // Re-throw so caller knows it failed
  }
};

const orderItemsHtml = (items = []) => items.map((item) => {
  const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
  const quantity = Number(item.quantity || 1);
  const price = Number(item.price || 0);
  const total = price * quantity;
  const weight = item.weight ? ` (${escapeHtml(item.weight)})` : '';
  return `<li>${escapeHtml(name || 'Item')}${weight} x ${quantity} - Rs.${total}</li>`;
}).join('');

const sendOrderEmail = async (order) => {
  try {
    const sent = await sendMailSafe({
      to: mailConfig.adminTo,
      subject: `New Brahmin Foods Order #${order.id}`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.5;color:#14251a;padding:20px;border:1px solid #1A5D1A;border-radius:10px;max-width:680px;">
          <h2 style="margin:0 0 14px;color:#1A5D1A;">New Order Received</h2>
          <p><strong>Order ID:</strong> #${escapeHtml(order.id)}</p>
          <p><strong>Customer:</strong> ${escapeHtml(order.customer_name)}</p>
          <p><strong>Phone:</strong> ${escapeHtml(order.phone)}</p>
          <p><strong>Address:</strong> ${escapeHtml(order.address)}</p>
          <p><strong>Delivery:</strong> ${escapeHtml(order.delivery_type || '-')}</p>
          <hr style="border:none;border-top:1px solid #d6e4d7;margin:16px 0;">
          <h3 style="margin:0 0 10px;">Items</h3>
          <ul>${orderItemsHtml(order.items)}</ul>
          <p style="font-size:18px;"><strong>Total:</strong> Rs.${Number(order.total_price || 0)}</p>
        </div>
      `
    });
    if (sent) console.log('Order notification sent to admin email through Mailtrap production SMTP.');
  } catch (err) {
    console.error('Order email failed:', err.message);
  }
};

const sendOrderStatusEmail = async (order) => {
  try {
    const sent = await sendMailSafe({
      to: mailConfig.adminTo,
      subject: `Order #${order.id} status updated to ${order.status}`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.5;color:#14251a;padding:20px;border:1px solid #1A5D1A;border-radius:10px;max-width:680px;">
          <h2 style="margin:0 0 14px;color:#1A5D1A;">Order Status Updated</h2>
          <p><strong>Order:</strong> #${escapeHtml(order.id)}</p>
          <p><strong>Customer:</strong> ${escapeHtml(order.customer_name || 'Customer')}</p>
          <p><strong>Phone:</strong> ${escapeHtml(order.phone || '-')}</p>
          <p><strong>Status:</strong> ${escapeHtml(order.status)}</p>
        </div>
      `
    });
    if (sent) console.log('Order status email sent to admin through Mailtrap production SMTP.');
  } catch (err) {
    console.error('Status email failed:', err.message);
  }
};

const notifyNewOrder = async (order) => {
  console.log('\n' + '='.repeat(70));
  console.log('🔔 NOTIFYNEWORDER FUNCTION CALLED');
  console.log('='.repeat(70));
  console.log('Order ID: ' + order.id);
  console.log('Customer: ' + order.customer_name);
  console.log('Admin Email Config: ' + (mailConfig.adminTo || 'NOT SET'));
  console.log('='.repeat(70) + '\n');
  
  try {
    await sendOrderEmail(order);
    console.log('✅ sendOrderEmail completed');
  } catch (err) {
    console.error('❌ sendOrderEmail threw error:', err.message);
    throw err;
  }
};

const notifyOrderStatus = async (order) => {
  await sendOrderStatusEmail(order);
};

module.exports = {
  sendOrderEmail,
  sendOrderStatusEmail,
  notifyNewOrder,
  notifyOrderStatus
};