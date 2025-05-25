// routes/orders.js
const express = require('express');
const router = express.Router();
const db = require('../db');
const Razorpay = require('razorpay');
const crypto = require('crypto');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

const safeParseFloat = (value, fallback = 0) => {
  const num = parseFloat(value);
  return isNaN(num) ? fallback : num;
};

const validateOrderData = (data) => {
  if (!data.items || !Array.isArray(data.items) || data.items.length === 0) return 'Items are required and must be a non-empty array.';
  for (const item of data.items) {
    if (!item.name || (item.price === undefined || item.price === null) || !item.quantity) return 'Each item must have name, price, and quantity.';
    if (isNaN(safeParseFloat(item.price)) || isNaN(parseInt(item.quantity))) return 'Item price and quantity must be valid numbers.';
  }
  if (!data.customerInfo) return 'Customer information is required.';
  if (!data.customerInfo.name || data.customerInfo.name.trim() === '') return 'Customer name is required.';
  if (!data.customerInfo.phone || !/^[6-9][0-9]{9}$/.test(data.customerInfo.phone.trim())) return 'Valid 10-digit customer phone is required.'; // Updated regex
  if (!data.customerInfo.address || data.customerInfo.address.trim() === '') return 'Customer address is required.';
  if (data.total === undefined || data.total === null || isNaN(safeParseFloat(data.total, -1)) || safeParseFloat(data.total, -1) < 0) return 'Total amount is invalid.';
  if (!data.deliveryType || data.deliveryType.trim() === '') return 'Delivery type is required.';
  // Add validation for city, state, pincode from customerInfo if they are mandatory for DB
  if (!data.customerInfo.city || data.customerInfo.city.trim() === '') return 'Customer city is required.';
  if (!data.customerInfo.state || data.customerInfo.state.trim() === '') return 'Customer state is required.';
  if (!data.customerInfo.pincode || !/^[1-9][0-9]{5}$/.test(data.customerInfo.pincode.trim())) return 'Valid 6-digit customer pincode is required.';

  return null;
};


// =========================================================================
// Endpoint 1: Create Razorpay Order (Client calls this first in checkout)
// NO DATABASE INSERTION HERE FOR THE MAIN ORDER
// =========================================================================
router.post('/create-razorpay-order', async (req, res) => {
  try {
    const { amount, currency = "INR" } = req.body;

    console.log(`💳 Request to create Razorpay order. Amount: ${amount}, Currency: ${currency}`);

    if (!amount || isNaN(parseFloat(amount)) || parseFloat(amount) <= 0) {
      return res.status(400).json({ success: false, error: 'Valid amount is required and must be a positive number.' });
    }
     if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      console.error("FATAL: Razorpay Key ID or Secret is not configured on the server!");
      return res.status(500).json({ success: false, error: "Payment gateway configuration error on server." });
    }


    const options = {
      amount: Math.round(safeParseFloat(amount)), // Amount should be in paise, client sends total*100
      currency: currency,
      receipt: `receipt_temp_${Date.now()}`, // Temporary receipt for Razorpay
      notes: {
        description: `Payment for Brahmin Foods Order (Pending finalization)`
      }
    };
    console.log("💰 Razorpay order creation options:", options);

    const razorpayOrder = await razorpay.orders.create(options);

    if (!razorpayOrder || !razorpayOrder.id) {
      console.error("❌ Razorpay order creation failed. Response:", razorpayOrder);
      throw new Error('Razorpay order creation failed. No order ID returned.');
    }

    console.log("✅ Razorpay order created successfully (NO DB INSERT YET):", razorpayOrder);

    return res.json({
      success: true,
      message: "Razorpay order created. Proceed with payment.",
      razorpay_order_id: razorpayOrder.id,
      amount: razorpayOrder.amount, // Amount in paise
      currency: razorpayOrder.currency,
      key: process.env.RAZORPAY_KEY_ID // Send key to client for Razorpay initialization
    });

  } catch (error) {
    console.error("❌ Razorpay order creation error:", error.message);
    if (error.error && error.error.description) {
        console.error("Razorpay Error Details:", error.error.description, "Field:", error.error.field);
        return res.status(error.statusCode || 500).json({
            success: false,
            error: "Failed to create Razorpay payment order.",
            details: error.error.description
        });
    }
    return res.status(500).json({
      success: false,
      error: "Failed to create Razorpay payment order.",
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});


// ======================================================================================
// Endpoint 2: Confirm Payment and Save Order (Client calls this after successful RZP payment)
// DATABASE INSERTION HAPPENS HERE
// ======================================================================================
router.post('/confirm-and-save', async (req, res) => {
  const {
    orderDetails, // This is the completeOrderDataForDB from client
    razorpay_payment_id,
    razorpay_order_id,
    razorpay_signature
  } = req.body;

  console.log("🔔 Request to confirm payment and save order. RZP Order ID:", razorpay_order_id);
  // console.log("Order Details Received:", JSON.stringify(orderDetails, null, 2).substring(0, 500) + "..."); // Log carefully in prod

  // --- 1. Basic Validation & Security Checks ---
  if (!process.env.RAZORPAY_KEY_SECRET) {
    console.error("FATAL: RAZORPAY_KEY_SECRET is not defined in environment variables!");
    return res.status(500).json({ success: false, error: "Server configuration error: Payment secret missing." });
  }
  if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !orderDetails) {
    return res.status(400).json({ success: false, error: 'Missing required payment verification or order details fields.' });
  }

  // --- 2. Verify Razorpay Signature ---
  const bodyToVerify = razorpay_order_id + "|" + razorpay_payment_id;
  let generated_signature;
  try {
    generated_signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(bodyToVerify.toString())
      .digest('hex');
  } catch (sigError) {
     console.error("❌ Error generating signature:", sigError);
     return res.status(500).json({ success: false, error: 'Internal error during payment verification.' });
  }


  if (generated_signature !== razorpay_signature) {
    console.warn("🚫 Payment verification failed: Signature mismatch.", { generated_signature, razorpay_signature });
    // DO NOT save the order if signature fails.
    // Optionally, you could log this attempt to a separate 'failed_attempts' table if desired.
    return res.status(400).json({ success: false, error: 'Invalid payment signature. Payment not confirmed.' });
  }

  console.log("✅ Razorpay signature verified successfully.");

  // --- 3. Validate Order Data from Client ---
  const validationError = validateOrderData(orderDetails);
  if (validationError) {
    console.warn("🚫 Order data validation failed POST-PAYMENT (should ideally be caught client-side):", validationError);
    // This is a tricky state: payment succeeded, but data is bad.
    // Log this as a high-priority issue. You might need to manually create the order or contact the user.
    // For now, return an error, but ensure you log `razorpay_payment_id` for reconciliation.
    return res.status(400).json({
      success: false,
      error: `Order data validation failed: ${validationError}. Payment ID: ${razorpay_payment_id}. Please contact support.`,
      details: "Validation failed for order data."
    });
  }

  // --- 4. Save Order to Database ---
  try {
    const {
      items, subtotal, shipping, total, totalWeightInKg, // Ensure client sends totalWeightInKg
      customerInfo, deliveryType, paymentMethod, courierPreference
    } = orderDetails;

    let serializedItems;
    try {
      serializedItems = JSON.stringify(items);
    } catch (e) {
      console.error('❌ Invalid items format during order save:', e.message, "Received items:", items);
      // Again, tricky. Payment done. Log and inform.
      return res.status(400).json({ success: false, error: `Invalid items format. Payment ID: ${razorpay_payment_id}. Contact support.` });
    }

    const sql = `
      INSERT INTO orders (
        customer_name, phone, address, city, state, pincode, items,
        subtotal, shipping, total_price, weight,
        delivery_type, courier_preference, payment_method,
        payment_status, order_status,
        razorpay_payment_id, razorpay_order_id, razorpay_signature,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
    `;

    const values = [
      customerInfo.name.trim(),
      customerInfo.phone.trim(),
      customerInfo.address, // Full address from client
      customerInfo.city,
      customerInfo.state,
      customerInfo.pincode,
      serializedItems,
      safeParseFloat(subtotal),
      safeParseFloat(shipping),
      safeParseFloat(total),
      safeParseFloat(totalWeightInKg, 0.5),
      deliveryType,
      courierPreference || null, // Handle optional field
      paymentMethod || 'Online - Razorpay',
      'completed',    // Payment is successful
      'Processing',   // Initial status after successful payment
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature
    ];

    console.log("📦 Attempting to insert confirmed order into DB.");
    // console.log("SQL Values (shortened for logging):", values.map(v => (typeof v === 'string' && v.length > 100) ? v.substring(0,100)+"..." : v));


    const [result] = await db.promise().query(sql, values);

    if (!result || typeof result.insertId === 'undefined' || result.affectedRows !== 1) {
        console.error("❌ DB insert failed for confirmed order. RZP Payment ID:", razorpay_payment_id, "Result:", result);
        // CRITICAL: Payment succeeded, DB insert failed. Log extensively for manual recovery.
        throw new Error(`Database operation failed to save confirmed order for RZP Payment ID: ${razorpay_payment_id}.`);
    }

    const internalDbOrderId = result.insertId;
    console.log(`✅ Confirmed order saved successfully to DB. Internal Order ID: ${internalDbOrderId}, RZP Payment ID: ${razorpay_payment_id}`);
    return res.status(201).json({
      success: true,
      message: 'Order confirmed and saved successfully.',
      internalOrderId: internalDbOrderId,
      razorpayPaymentId: razorpay_payment_id
    });

  } catch (error) {
    console.error('❌ Error saving confirmed order to DB (POST /api/orders/confirm-and-save):', error.message);
    console.error("Stack:", error.stack);
    if (error.sqlMessage) {
      console.error('SQL Error:', error.sqlMessage);
    }
    // CRITICAL: Payment succeeded, but something went wrong saving to DB.
    // Inform client to contact support with their Razorpay Payment ID.
    return res.status(500).json({
      success: false,
      error: 'Order paid, but a server error occurred while saving. Please contact support with your payment details.',
      details: `RZP Payment ID: ${razorpay_payment_id}. Error: ${process.env.NODE_ENV === 'development' ? error.message : 'Internal error.'}`
    });
  }
});


// ==============================================================
// Get order by ID (Public or for customer after payment)
// REMAINS LARGELY THE SAME
// ==============================================================
router.get('/:id', async (req, res) => {
  try {
    const orderId = req.params.id;
    if (isNaN(parseInt(orderId, 10))) {
      return res.status(400).json({ error: 'Invalid order ID format.' });
    }

    const [rows] = await db.promise().query(
      `SELECT id, customer_name, phone, address, city, state, pincode, items, 
              subtotal, shipping, total_price, weight, 
              order_status, payment_method, payment_status, 
              delivery_type, courier_preference,
              razorpay_payment_id, razorpay_order_id,
              created_at 
       FROM orders WHERE id = ?`,
      [orderId]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found.` });
    }

    const order = rows[0];

    try {
      if (order.items && typeof order.items === 'string') {
        order.items = JSON.parse(order.items);
      } else if (!Array.isArray(order.items)) {
        order.items = [];
      }
    } catch (e) {
      console.warn(`Failed to parse items for order ${order.id} during public fetch:`, e.message);
      order.items = [];
    }

    return res.json({
      success: true,
      order: order
    });
  } catch (error) {
    console.error(`❌ Error fetching order (ID: ${req.params.id}):`, error.message);
    return res.status(500).json({
      error: 'Failed to fetch order details.',
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});


// Remove the old POST / endpoint as its logic is now in /confirm-and-save
// Remove the old /verify-payment endpoint as its logic is now in /confirm-and-save

module.exports = router;