require('dotenv').config();
const { sendOrderEmail } = require('./services/email');

sendOrderEmail({
  id: 'TEST-' + Date.now(),
  customer_name: 'Test Customer',
  phone: '9999999999',
  address: 'Test address, Test city',
  delivery_type: 'Test delivery',
  total_price: 123,
  items: [
    { name: { en: 'Test Product' }, quantity: 1, price: 123, weight: '250g' }
  ]
}).then(() => {
  console.log('Mailtrap production email check finished. If production credentials are correct, check the ADMIN_EMAIL inbox.');
  process.exit(0);
}).catch((error) => {
  console.error('Mailtrap production email check failed:', error.message);
  process.exit(1);
});