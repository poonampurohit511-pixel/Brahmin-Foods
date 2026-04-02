// Test script to send a demo order
require('dotenv').config();
const https = require('https');
const http = require('http');
const crypto = require('crypto');

// Demo order data
const demoOrder = {
  razorpay_payment_id: 'pay_demo_12345',
  razorpay_order_id: 'order_demo_12345',
  razorpay_signature: 'demo_signature_12345',
  orderDetails: {
    items: [
      { name: 'Biryani Rice', quantity: 2, price: 250 },
      { name: 'Paneer Tikka', quantity: 1, price: 350 }
    ],
    subtotal: 850,
    shipping: 50,
    total: 900,
    totalWeightInKg: 2.5,
    customerInfo: {
      name: 'Demo Customer',
      phone: '9876543210',
      address: '123 Test Street',
      city: 'Bangalore',
      state: 'Karnataka',
      pincode: '560001'
    },
    deliveryType: 'Home Delivery',
    courierPreference: 'Standard',
    paymentMethod: 'Online - Razorpay'
  }
};

// Generate a valid signature for demo purposes
const razorpay_key_secret = process.env.RAZORPAY_KEY_SECRET;
const bodyToVerify = demoOrder.razorpay_order_id + '|' + demoOrder.razorpay_payment_id;
const generated_signature = crypto
  .createHmac('sha256', razorpay_key_secret)
  .update(bodyToVerify.toString())
  .digest('hex');

demoOrder.razorpay_signature = generated_signature;

const postData = JSON.stringify(demoOrder);

const options = {
  hostname: 'localhost',
  port: 3000,
  path: '/api/orders/confirm-and-save',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(postData)
  }
};

const req = http.request(options, (res) => {
  let data = '';

  res.on('data', (chunk) => {
    data += chunk;
  });

  res.on('end', () => {
    console.log('\n✅ Response Status:', res.statusCode);
    console.log('Response Body:', JSON.parse(data));
  });
});

req.on('error', (error) => {
  console.error('❌ Error sending demo order:', error.message);
});

console.log('📤 Sending demo order to localhost:3000/api/orders/confirm-and-save...');
req.write(postData);
req.end();
