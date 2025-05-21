const express = require('express');
const router = express.Router();
const db = require('../db'); // Assuming db.js exports the pool with the .promise() method added
const Razorpay = require('razorpay');
const crypto = require('crypto');

// Initialize Razorpay instance with environment variables
// Ensure these are set in your .env file
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Helper function to safely parse float, returning fallback on NaN
const safeParseFloat = (value, fallback = 0) => {
  const num = parseFloat(value);
  return isNaN(num) ? fallback : num;
};

// Helper function to validate order data
const validateOrderData = (data) => {
  if (!data.items || !Array.isArray(data.items) || data.items.length === 0) return 'Items are required and must be a non-empty array.';
  for (const item of data.items) {
    if (!item.name || (!item.price && item.price !==0) || !item.quantity) return 'Each item must have name, price, and quantity.';
    if (isNaN(parseFloat(item.price)) || isNaN(parseInt(item.quantity))) return 'Item price and quantity must be valid numbers.';
  }
  if (!data.customerInfo) return 'Customer information is required.';
  if (!data.customerInfo.name || data.customerInfo.name.trim() === '') return 'Customer name is required.';
  if (!data.customerInfo.phone || !/^[0-9]{10}$/.test(data.customerInfo.phone.trim())) return 'Valid 10-digit customer phone is required.';
  if (!data.customerInfo.address || data.customerInfo.address.trim() === '') return 'Customer address is required.';
  if (isNaN(safeParseFloat(data.total, -1)) || safeParseFloat(data.total, -1) < 0) return 'Total amount is invalid.';
  return null; // No validation errors
};


// =====================
// Place a new order in DB (Step 1 of checkout)
// =====================
router.post('/', async (req, res) => {
  console.log("🛒 Received request to create order in DB:", JSON.stringify(req.body, null, 2).substring(0, 500) + "...");
  try {
    const {
      items, // Expected to be an array of item objects
      subtotal,
      shipping,
      total, // This is the final amount client expects to pay
      customerInfo,
      deliveryType,
      paymentMethod,
      weight
    } = req.body;

    const validationError = validateOrderData(req.body);
    if (validationError) {
      console.warn("🚫 Order validation failed:", validationError);
      return res.status(400).json({ error: validationError });
    }

    let serializedItems;
    try {
      // Items from frontend should be an array of objects.
      // We stringify it for DB storage.
      if (Array.isArray(items)) {
        serializedItems = JSON.stringify(items);
      } else {
        // This case should ideally not happen if frontend sends correct format
        console.warn("⚠️ Items received were not an array, attempting to parse if string:", items);
        const parsed = JSON.parse(items); // If items is a JSON string representing an array
        if (!Array.isArray(parsed)) throw new Error("Items must be an array.");
        serializedItems = JSON.stringify(parsed);
      }
    } catch (e) {
      console.error('❌ Invalid items format during order creation:', e.message, "Received items:", items);
      return res.status(400).json({ error: 'Invalid items format. Must be an array of item objects.' });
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
      customerInfo.address, // Assuming address is already a well-formatted string from client
      serializedItems,
      safeParseFloat(subtotal),
      safeParseFloat(shipping),
      safeParseFloat(total), // This total will be used for Razorpay amount
      safeParseFloat(weight, 0.5), // Default weight if not provided or invalid
      deliveryType || 'guntur', // Default delivery type
      paymentMethod || 'Online', // Default payment method
      'pending', // Initial payment status
      'Pending'  // Initial order status, e.g., "Pending Payment"
    ];

    console.log("📦 Attempting to insert order into DB. SQL:", sql.substring(0,100)+"...", "Values:", values.map(v => typeof v === 'string' && v.length > 50 ? v.substring(0,50)+"..." : v));

    const [result] = await db.promise().query(sql, values); // Using the promisified version

    if (!result || !result.insertId) {
        console.error("❌ DB insert failed or did not return insertId. Result:", result);
        throw new Error("Database operation failed to create order.");
    }
    
    console.log(`✅ Order created successfully in DB. Order ID: ${result.insertId}, Payment Status: pending`);
    return res.status(201).json({
      success: true,
      message: 'Order initiated successfully. Proceed to payment.',
      orderId: result.insertId, // This is your internal DB order ID
      totalAmount: safeParseFloat(total), // Send back the total for Razorpay
      paymentStatus: 'pending'
    });

  } catch (error) {
    console.error('❌ Error creating order in DB:', error.message, error.stack);
    // Check for specific SQL errors if needed
    if (error.sqlMessage) {
        console.error('SQL Error Details:', error.sqlMessage);
    }
    return res.status(500).json({
      error: 'Failed to create order in database.',
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});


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
      receipt: `receipt_order_${internal_order_id}`, // Unique receipt ID for Razorpay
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
        // Decide if this is critical. Usually, it is.
        // For now, proceed, but log it. You might want to handle this more strictly.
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
        razorpay_order_id, // This is Razorpay's order_id
        razorpay_signature,
        internal_order_id // Your DB order ID, should be passed from client
    } = req.body;

    console.log("🔔 Request to verify payment. Data:", req.body);

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !internal_order_id) {
      return res.status(400).json({ error: 'Missing required payment verification fields.' });
    }

    // Construct the string for HMAC generation
    const bodyToVerify = razorpay_order_id + "|" + razorpay_payment_id;

    const generated_signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(bodyToVerify.toString()) // Ensure it's a string
      .digest('hex');

    if (generated_signature !== razorpay_signature) {
      console.warn("🚫 Payment verification failed: Signature mismatch.", {generated_signature, razorpay_signature});
      // Update order status to 'Payment Failed'
      await db.promise().query(
        `UPDATE orders SET payment_status = 'failed', status = 'Payment Failed', updated_at = NOW(), notes = CONCAT(IFNULL(notes,''), 'Payment verification failed: Signature mismatch. ') WHERE id = ? AND razorpay_order_id = ?`,
        [internal_order_id, razorpay_order_id]
      );
      return res.status(400).json({ success: false, error: 'Invalid payment signature. Payment failed.' });
    }

    // Signature is valid. Update order status in the database.
    const [updateResult] = await db.promise().query(
      `UPDATE orders 
       SET payment_status = 'completed',
           razorpay_payment_id = ?,
           razorpay_signature = ?,
           status = 'Processing', -- Or 'Confirmed', 'Paid'
           updated_at = NOW(),
           notes = CONCAT(IFNULL(notes,''), 'Payment verified. ')
       WHERE id = ? AND razorpay_order_id = ?`,
      [razorpay_payment_id, razorpay_signature, internal_order_id, razorpay_order_id]
    );

    if (updateResult.affectedRows === 0) {
        console.warn(`⚠️ Payment verified, but DB update for order ID ${internal_order_id} (Razorpay Order ID ${razorpay_order_id}) affected 0 rows. Might be already updated or mismatched IDs.`);
        // Check if it was already completed
        const [checkOrder] = await db.promise().query('SELECT payment_status, status FROM orders WHERE id = ? AND razorpay_order_id = ?', [internal_order_id, razorpay_order_id]);
        if (checkOrder && checkOrder.length > 0 && checkOrder[0].payment_status === 'completed') {
            console.log("Order already marked as completed. Proceeding as success.");
            return res.json({ success: true, message: 'Payment verified successfully (already updated).', orderId: internal_order_id });
        }
        // If not already completed, this is an issue.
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

    // Consider adding session validation if this should be protected
    // or if a customer can only see their own orders.
    // For now, assuming it's for an order confirmation page.

    const [rows] = await db.promise().query(
      `SELECT id, customer_name, address, items, subtotal, shipping, total_price, weight, status, payment_method, payment_status, delivery_type, created_at 
       FROM orders WHERE id = ?`, // Select specific fields to avoid exposing sensitive data like full Razorpay details unless needed
      [orderId]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found.` });
    }

    const order = rows[0];
    
    // Parse items if they're stored as JSON string
    try {
      if (order.items && typeof order.items === 'string') {
        order.items = JSON.parse(order.items);
      } else if (!Array.isArray(order.items)) {
        order.items = []; // Default to empty array if not string or array
      }
    } catch (e) {
      console.warn(`Failed to parse items for order ${order.id} during public fetch:`, e.message);
      order.items = []; // Default to empty array on parse error
    }

    return res.json({
      success: true,
      order: order
    });
  } catch (error) {
    console.error(`❌ Error fetching order (ID: ${orderId}):`, error.message);
    return res.status(500).json({ 
      error: 'Failed to fetch order details.',
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});

// Note: Admin-specific GET all orders, PUT, DELETE are in routes/admin.js

module.exports = router;