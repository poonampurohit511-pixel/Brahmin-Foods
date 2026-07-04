require('dotenv').config();
const { sendWhatsAppNotification } = require('./services/whatsapp');

const demoOrder = {
  id: 'TEST-0001',
  customer_name: 'Test User',
  phone: '9876543210',
  address: '123 Demo Street, Test City',
  delivery_type: 'Home Delivery',
  total_price: 650,
  items: [
    { name: 'Chakkalu', quantity: 1, weight: '250g', price: 100 },
    { name: 'Poha', quantity: 2, weight: '150g', price: 80 },
    { name: 'Samosa', quantity: 3, weight: '100g', price: 50 }
  ]
};

(async () => {
  console.log('📲 Running direct WhatsApp test script...');
  const success = await sendWhatsAppNotification(demoOrder, {
    numbers: process.env.FAST2SMS_WHATSAPP_ADMIN_1 || process.env.FAST2SMS_WHATSAPP_ADMIN_NUMBERS
  });
  console.log(`\n✅ WhatsApp test finished. success=${success}`);
})();
