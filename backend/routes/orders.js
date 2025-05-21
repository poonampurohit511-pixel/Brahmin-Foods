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
    if (!item.name || (item.price === undefined || item.price === null) || !item.quantity) return 'Each item must have name, price, and quantity.'; // Allow price to be 0
    if (isNaN(parseFloat(item.price)) || isNaN(parseInt(item.quantity))) return 'Item price and quantity must be valid numbers.';
  }
  if (!data.customerInfo) return 'Customer information is required.';
  if (!data.customerInfo.name || data.customerInfo.name.trim() === '') return 'Customer name is required.';
  if (!data.customerInfo.phone || !/^[0-9]{10}$/.test(data.customerInfo.phone.trim())) return 'Valid 10-digit customer phone is required.';
  if (!data.customerInfo.address || data.customerInfo.address.trim() === '') return 'Customer address is required.';
  if (data.total === undefined || data.total === null || isNaN(safeParseFloat(data.total, -1)) || safeParseFloat(data.total, -1) < 0) return 'Total amount is invalid.';
  return null;
};

// =====================
// Place a new order in DB (Step 1 of checkout)
// =====================
router.post('/', async (req, res) => {
  console.log("🛒 Received request to create order in DB (first 500 chars):", JSON.stringify(req.body, null, 2).substring(0, 500) + "...");
  try {
    const {
      items, subtotal, shipping, total,
      customerInfo, deliveryType, paymentMethod, weight
    } = req.body;

    const validationError = validateOrderData(req.body);
    if (validationError) {
      console.warn("🚫 Order validation failed:", validationError, "Request Body:", req.body);
      return res.status(400).json({ error: validationError, details: "Validation failed for order data." });
    }

    let serializedItems;
    try {
      if (Array.isArray(items)) {
        serializedItems = JSON.stringify(items);
      } else {
        console.warn("⚠️ Items received were not an array during order creation:", items);
        const parsed = JSON.parse(items); 
        if (!Array.isArray(parsed)) throw new Error("Parsed items is not an array.");
        serializedItems = JSON.stringify(parsed);
      }
    } catch (e) {
      console.error('❌ Invalid items format during order creation:', e.message, "Received items:", items);
      return res.status(400).json({ error: 'Invalid items format. Must be an array of item objects or a valid JSON string representing an array.' });
    }

    const sql = `
      INSERT INTO orders (
        customer_name, phone, address, items,
        subtotal, shipping, total_price, weight,
        delivery_type, payment_method,
        payment_status, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
    `;

    const values = [
      customerInfo.name.trim(),
      customerInfo.phone.trim(),
      customerInfo.address,
      serializedItems,
      safeParseFloat(subtotal),
      safeParseFloat(shipping),
      safeParseFloat(total),
      safeParseFloat(weight, 0.5),
      deliveryType || 'guntur',
      paymentMethod || 'Online',
      'pending',
      'Pending'
    ];

    console.log("📦 Attempting to insert order into DB.");
    // console.log("SQL Query (template):", sql); // For verifying query structure
    // console.log("SQL Values:", values); // Log full values in dev if needed, be careful with sensitive data

    // More detailed logging for values being inserted
    console.log("SQL Values (shortened for logging):", values.map(v => (typeof v === 'string' && v.length > 100) ? v.substring(0, 100) + "..." : v));


    const [result] = await db.promise().query(sql, values);

    // Log the raw result object from mysql2 for detailed inspection
    console.log("📊 DB Insert Result:", JSON.stringify(result, null, 2));

    if (!result || typeof result.insertId === 'undefined' || result.affectedRows !== 1) {
        console.error("❌ DB insert failed or did not return expected result. Affected Rows:", result ? result.affectedRows : 'N/A', "Insert ID:", result ? result.insertId : 'N/A');
        // Additional check if insertId is 0, which can also indicate issues with auto_increment or a specific DB setup.
        if (result && result.insertId === 0 && result.affectedRows === 1) {
             console.warn("⚠️ DB Insert returned insertId as 0, but affected 1 row. This might be an issue with PK or AUTO_INCREMENT setup if an ID > 0 was expected.");
        }
        throw new Error("Database operation failed to create order or returned an unexpected result.");
    }
    
    console.log(`✅ Order created successfully in DB. Order ID: ${result.insertId}, Payment Status: pending`);
    return res.status(201).json({
      success: true,
      message: 'Order initiated successfully. Proceed to payment.',
      orderId: result.insertId,
      totalAmount: safeParseFloat(total),
      paymentStatus: 'pending'
    });

  } catch (error) {
    console.error('❌ Error creating order in DB (POST /api/orders):', error.message);
    console.error("Error Stack:", error.stack); // Full stack trace
    if (error.sqlMessage) { // Log SQL-specific errors if available
        console.error('SQL Error State:', error.sqlState);
        console.error('SQL Error Code:', error.errno);
        console.error('SQL Error Message:', error.sqlMessage);
    }
    return res.status(500).json({
      error: 'Failed to create order in database.',
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred. Please contact support.'
    });
  }
});

// ... (rest of the routes/orders.js file remains the same as provided in the previous response) ...
// =====================
// Razorpay order creation (Step 2 of checkout)
// =====================
router.post('/create-razorpay-order', async (req, res) => {
  // Renamed from '/create-order' to be more specific
  try {
    const { amount, internal_order_id } = req.body; // amount from client, internal_order_id is from previous step

    console.log(`💳 Request to create Razorpay order for internal_order_id: ${internal_order_id}, amount: ${amount}`);

    if (!amount || isNaN(parseFloat(amount)) || parseFloat(amount) <= 0) {
      return res.status(400).json({ error: 'Valid amount is required and must be a positive number.' });
    }
    if (!internal_order_id) {
      return res.status(400).json({ error: 'Internal Order ID (receipt) is required.' });
    }

    const options = {
      amount: Math.round(safeParseFloat(amount) * 100), // Amount in paise
      currency: "INR",
      receipt: `receipt_order_${internal_order_id}_${Date.now()}`, // Unique receipt ID for Razorpay
      notes: {
        internal_db_order_id: internal_order_id.toString(), // Link to your DB order
        description: `Payment for Brahmin Foods Order #${internal_order_id}`
      }
    };
    console.log("💰 Razorpay order creation options:", options);

    const razorpayOrder = await razorpay.orders.create(options);
    
    if (!razorpayOrder || !razorpayOrder.id) {
      console.error("❌ Razorpay order creation failed. Response:", razorpayOrder);
      throw new Error('Razorpay order creation failed. No order ID returned.');
    }

    console.log("✅ Razorpay order created successfully:", razorpayOrder);

    // Update your DB order with the razorpay_order_id
    const [updateResult] = await db.promise().query(
      'UPDATE orders SET razorpay_order_id = ?, updated_at = NOW() WHERE id = ?',
      [razorpayOrder.id, internal_order_id]
    );

    if(updateResult.affectedRows === 0){
        console.warn(`⚠️ Could not update internal order ${internal_order_id} with Razorpay order ID ${razorpayOrder.id}. Order not found or no change.`);
    } else {
        console.log(`🔗 Internal order ${internal_order_id} updated with Razorpay Order ID ${razorpayOrder.id}.`);
    }

    return res.json({
      success: true,
      message: "Razorpay order created successfully.",
      razorpay_order_id: razorpayOrder.id, // This is Razorpay's order_id
      amount: razorpayOrder.amount, // Amount in paise
      currency: razorpayOrder.currency,
      key: process.env.RAZORPAY_KEY_ID // Send key back for client-side Razorpay init
    });

  } catch (error) {
    console.error("❌ Razorpay order creation error:", error.message);
    if (error.error && error.error.description) { // Razorpay specific error structure
        console.error("Razorpay Error Details:", error.error.description, "Field:", error.error.field);
        return res.status(error.statusCode || 500).json({
            error: "Failed to create Razorpay payment order.",
            details: error.error.description
        });
    }
    return res.status(500).json({ 
      error: "Failed to create Razorpay payment order.",
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});

// =====================
// Payment verification (Step 3 of checkout)
// =====================
router.post('/verify-payment', async (req, res) => {
  try {
    const {
        razorpay_payment_id,
        razorpay_order_id, 
        razorpay_signature,
        internal_order_id 
    } = req.body;

    console.log("🔔 Request to verify payment. Data:", req.body);

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !internal_order_id) {
      return res.status(400).json({ error: 'Missing required payment verification fields.' });
    }

    const bodyToVerify = razorpay_order_id + "|" + razorpay_payment_id;

    const generated_signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(bodyToVerify.toString()) 
      .digest('hex');

    if (generated_signature !== razorpay_signature) {
      console.warn("🚫 Payment verification failed: Signature mismatch.", {generated_signature, razorpay_signature});
      await db.promise().query(
        `UPDATE orders SET payment_status = 'failed', status = 'Payment Failed', updated_at = NOW(), notes = CONCAT(IFNULL(notes,''), 'Payment verification failed: Signature mismatch. ') WHERE id = ? AND razorpay_order_id = ?`,
        [internal_order_id, razorpay_order_id]
      );
      return res.status(400).json({ success: false, error: 'Invalid payment signature. Payment failed.' });
    }

    const [updateResult] = await db.promise().query(
      `UPDATE orders 
       SET payment_status = 'completed',
           razorpay_payment_id = ?,
           razorpay_signature = ?,
           status = 'Processing', 
           updated_at = NOW(),
           notes = CONCAT(IFNULL(notes,''), 'Payment verified. ')
       WHERE id = ? AND razorpay_order_id = ?`,
      [razorpay_payment_id, razorpay_signature, internal_order_id, razorpay_order_id]
    );

    if (updateResult.affectedRows === 0) {
        console.warn(`⚠️ Payment verified, but DB update for order ID ${internal_order_id} (Razorpay Order ID ${razorpay_order_id}) affected 0 rows. Might be already updated or mismatched IDs.`);
        const [checkOrder] = await db.promise().query('SELECT payment_status, status FROM orders WHERE id = ? AND razorpay_order_id = ?', [internal_order_id, razorpay_order_id]);
        if (checkOrder && checkOrder.length > 0 && checkOrder[0].payment_status === 'completed') {
            console.log("Order already marked as completed. Proceeding as success.");
            return res.json({ success: true, message: 'Payment verified successfully (already updated).', orderId: internal_order_id });
        }
        return res.status(500).json({ success: false, error: 'Payment verified, but failed to update order status in DB. Contact support.' });
    }

    console.log(`✅ Payment verified successfully for order ID ${internal_order_id}. Status updated to Processing.`);
    return res.json({ 
      success: true,
      message: 'Payment verified successfully and order status updated.',
      orderId: internal_order_id 
    });

  } catch (error) {
    console.error("❌ Payment verification error:", error.message, error.stack);
    return res.status(500).json({ 
      success: false,
      error: "Failed to verify payment due to an internal error.",
      details: process.env.NODE_ENV === 'development' ? error.message : 'Please contact support.'
    });
  }
});


// =====================
// Get order by ID (Public or for customer after payment)
// =====================
router.get('/:id', async (req, res) => {
  try {
    const orderId = req.params.id;
    if (isNaN(parseInt(orderId, 10))) {
      return res.status(400).json({ error: 'Invalid order ID format.' });
    }
    const [rows] = await db.promise().query(
      `SELECT id, customer_name, address, items, subtotal, shipping, total_price, weight, status, payment_method, payment_status, delivery_type, created_at 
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

module.exports = router;