require('dotenv').config();

console.log('\n=== EMAIL CONFIGURATION DEBUG ===\n');

// Check environment variables
console.log('📋 Environment Variables:');
console.log(`  MAILTRAP_HOST: ${process.env.MAILTRAP_HOST || '❌ MISSING'}`);
console.log(`  MAILTRAP_PORT: ${process.env.MAILTRAP_PORT || '❌ MISSING'}`);
console.log(`  MAILTRAP_USER: ${process.env.MAILTRAP_USER || '❌ MISSING'}`);
console.log(`  MAILTRAP_PASS: ${process.env.MAILTRAP_PASS ? '✅ SET' : '❌ MISSING'}`);
console.log(`  MAIL_FROM: ${process.env.MAIL_FROM || '❌ MISSING'}`);
console.log(`  ADMIN_EMAIL: ${process.env.ADMIN_EMAIL || '❌ MISSING'}`);

// Try to load the email service
console.log('\n📧 Loading Email Service...');
try {
  const emailService = require('./services/email');
  console.log('✅ Email service loaded successfully');
  
  // Test the sendOrderEmail function
  console.log('\n🧪 Testing sendOrderEmail function...');
  const testOrder = {
    id: 'TEST-' + Date.now(),
    customer_name: 'Test Customer',
    phone: '9999999999',
    address: 'Test address, Test city',
    delivery_type: 'Test delivery',
    total_price: 123,
    items: [
      { name: { en: 'Test Product' }, quantity: 1, price: 123, weight: '250g' }
    ]
  };
  
  emailService.sendOrderEmail(testOrder).then(() => {
    console.log('✅ Email test completed');
    process.exit(0);
  }).catch((err) => {
    console.error('❌ Email test failed:', err.message);
    console.error(err);
    process.exit(1);
  });
  
} catch (error) {
  console.error('❌ Failed to load email service:', error.message);
  console.error(error);
  process.exit(1);
}
