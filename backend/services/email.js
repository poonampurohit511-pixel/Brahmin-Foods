const https = require('https');

const mailConfig = {
  // Mailtrap HTTP API configuration
  apiHost: 'send.api.mailtrap.io',
  apiKey: process.env.MAILTRAP_PASS, // Using API key approach
  from: process.env.MAIL_FROM || 'Brahmin Foods <no-reply@brahminfoods.in>',
  adminTo: process.env.ADMIN_EMAIL,
  // Legacy SMTP config (for reference)
  smtpHost: process.env.MAILTRAP_HOST,
  smtpPort: Number(process.env.MAILTRAP_PORT || 2525),
  smtpUser: process.env.MAILTRAP_USER
};

console.log(`📧 Email Service Initialized (HTTP API Mode):`);
console.log(`   API Host: ${mailConfig.apiHost}`);
console.log(`   API Key: ${mailConfig.apiKey ? '***' : 'MISSING'}`);
console.log(`   From: ${mailConfig.from}`);
console.log(`   Admin Email: ${mailConfig.adminTo}`);

const isMissingValue = (value) => !value || /^your_/i.test(String(value).trim());

const missingMailKeys = () => [
  ['MAILTRAP_API_KEY', mailConfig.apiKey],
  ['ADMIN_EMAIL', mailConfig.adminTo]
].filter(([, value]) => isMissingValue(value)).map(([key]) => key);

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

// Parse "Name <email@example.com>" format into object
const parseFromAddress = (fromString) => {
  const match = fromString.match(/^(.+?)\s*<(.+?)>$/);
  if (match) {
    return { name: match[1].trim(), email: match[2].trim() };
  }
  return { email: fromString.trim() };
};

// HTTP API request helper for Mailtrap
const sendViaMailtrapAPI = async (emailData) => {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(emailData);
    
    const options = {
      hostname: mailConfig.apiHost,
      path: '/api/send',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${mailConfig.apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data}`));
          }
        } catch (e) {
          reject(new Error(`API Error: ${data}`));
        }
      });
    });
    
    req.on('error', (err) => {
      reject(new Error(`Network error: ${err.message}`));
    });
    
    req.on('timeout', () => {
      req.abort();
      reject(new Error('API request timeout (30s)'));
    });
    
    req.setTimeout(30000); // 30 second timeout
    req.write(postData);
    req.end();
  });
};

const sendMailSafe = async (message) => {
  const missing = missingMailKeys();
  if (missing.length) {
    console.error(`❌ EMAIL SKIPPED: Missing config: ${missing.join(', ')}`);
    console.error(`   MAILTRAP_API_KEY: ${mailConfig.apiKey ? '***' : 'MISSING'}`);
    console.error(`   ADMIN_EMAIL: ${mailConfig.adminTo}`);
    return false;
  }
  try {
    // Split comma-separated emails into array if needed
    const recipientEmails = typeof message.to === 'string' 
      ? message.to.split(',').map(e => e.trim()).filter(e => e)
      : Array.isArray(message.to) ? message.to : [message.to];
    
    console.log(`📧 Attempting to send email via HTTP API...`);
    console.log(`   To: ${JSON.stringify(recipientEmails)}`);
    console.log(`   Subject: ${message.subject}`);
    console.log(`   From: ${mailConfig.from}`);
    
    // Build Mailtrap API request
    const emailPayload = {
      from: parseFromAddress(mailConfig.from),
      to: recipientEmails.map(email => ({ email })),
      subject: message.subject,
      html: message.html || message.text,
      text: message.text || ''
    };
    
    const result = await sendViaMailtrapAPI(emailPayload);
    
    console.log(`✅ Email sent successfully via HTTP API!`);
    console.log(`   Message ID: ${result.id || 'ok'}`);
    console.log(`   Recipients: ${JSON.stringify(recipientEmails)}`);
    return true;
  } catch (err) {
    console.error(`❌ EMAIL SEND FAILED: ${err.message}`);
    console.error(`   Error Details:`, err);
    throw err; // Re-throw so caller knows it failed
  }
};

const orderItemsHtml = (items = []) => items.map((item) => {
  const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
  const quantity = Number(item.quantity || 1);
  const price = Number(item.price || 0);
  const total = price * quantity;
  const weight = item.weight ? String(item.weight).trim() : '';
  const label = weight
    ? `${escapeHtml(name || 'Item')} - ${escapeHtml(weight)}x${quantity}`
    : `${escapeHtml(name || 'Item')} x${quantity}`;
  return `<li>${label} - Rs.${total}</li>`;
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
          <p><strong>Admin Panel:</strong> <a href="https://www.brahminfoods.in/admin" style="color:#1A5D1A;text-decoration:none;">www.brahminfoods.in/admin</a></p>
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