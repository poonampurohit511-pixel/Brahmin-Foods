const express = require('express');
const router = express.Router();
const db = require('../db');
const Razorpay = require('razorpay');
const crypto = require('crypto');

// Initialize Razorpay instance with environment variables
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Helper functions
const safeParseFloat = (value, fallback = 0) => {
  const num = parseFloat(value);
  return isNaN(num) ? fallback : num;
};

const validateOrderData = (data) => {
  if (!data.items || !data.items.length) return 'Items are required';
  if (!data.customerInfo) return 'Customer information is required';
  if (!data.customerInfo.name) return 'Customer name is required';
  if (!data.customerInfo.phone) return 'Customer phone is required';
  if (!data.customerInfo.address) return 'Customer address is required';
  return null;
};

// =====================
// Razorpay order creation
// =====================
router.post('/create-order', async (req, res) => {
  try {
    const { amount, order_id } = req.body;

    if (!amount || isNaN(amount)) {
      return res.status(400).json({ error: 'Amount is required and must be a number' });
    }

    if (!order_id) {
      return res.status(400).json({ error: 'Order ID is required' });
    }

    const options = {
      amount: Math.round(amount * 100), // convert rupees to paise
      currency: "INR",
      receipt: `receipt_${order_id}`,
      notes: {
        order_id: order_id.toString()
      }
    };

    const order = await razorpay.orders.create(options);
    
    if (!order || !order.id) {
      throw new Error('Razorpay order creation failed');
    }

    // Update order with Razorpay order ID
    await db.query('UPDATE orders SET razorpay_order_id = ? WHERE id = ?', [order.id, order_id]);

    return res.json({
      success: true,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency
    });
  } catch (error) {
    console.error("❌ Razorpay order creation error:", error);
    return res.status(500).json({ 
      error: "Failed to create Razorpay order",
      details: error.error?.description || error.message
    });
  }
});

// =====================
// Payment verification
// =====================
router.post('/verify-payment', async (req, res) => {
  try {
    const { razorpay_payment_id, razorpay_order_id, razorpay_signature, order_id } = req.body;

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !order_id) {
      return res.status(400).json({ error: 'Missing required payment verification fields' });
    }

    // Verify the payment signature
    const generated_signature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest('hex');

    if (generated_signature !== razorpay_signature) {
      return res.status(400).json({ error: 'Invalid payment signature' });
    }

    // Update order status in database
    await db.query(
      `UPDATE orders 
       SET payment_status = 'completed',
           razorpay_payment_id = ?,
           razorpay_signature = ?,
           status = 'Processing',
           updated_at = NOW()
       WHERE id = ?`,
      [razorpay_payment_id, razorpay_signature, order_id]
    );

    return res.json({ 
      success: true,
      message: 'Payment verified successfully'
    });
  } catch (error) {
    console.error("❌ Payment verification error:", error);
    return res.status(500).json({ 
      error: "Failed to verify payment",
      details: error.message || 'Unknown error'
    });
  }
});

// =====================
// Place a new order in DB
// =====================
router.post('/', async (req, res) => {
  try {
    const {
      items,
      subtotal,
      shipping,
      total,
      customerInfo,
      deliveryType,
      paymentMethod,
      weight
    } = req.body;

    const validationError = validateOrderData(req.body);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    // Serialize items with validation
    let serializedItems;
    try {
      serializedItems = typeof items === 'string' ? 
        JSON.stringify(JSON.parse(items)) : 
        JSON.stringify(items);
    } catch (e) {
      console.error('❌ Invalid items format:', e.message);
      return res.status(400).json({ error: 'Invalid items format' });
    }

    const sql = `
      INSERT INTO orders (
        customer_name,
        phone,
        address,
        items,
        subtotal,
        shipping,
        total_price,
        weight,
        delivery_type,
        payment_method,
        payment_status,
        status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const values = [
      customerInfo.name.trim(),
      customerInfo.phone.trim(),
      customerInfo.address,
      serializedItems,
      safeParseFloat(subtotal),
      safeParseFloat(shipping),
      safeParseFloat(total),
      safeParseFloat(weight, 1),
      deliveryType || 'guntur',
      paymentMethod || 'Online',
      'pending', // Initial payment status
      'Processing' // Initial order status
    ];

    const [result] = await db.promise().query(sql, values);
    
    return res.status(201).json({
      success: true,
      message: 'Order created successfully',
      orderId: result.insertId,
      paymentStatus: 'pending'
    });

  } catch (error) {
    console.error('❌ Error creating order:', error);
    return res.status(500).json({ 
      error: 'Failed to create order',
      details: error.message || 'Unknown error'
    });
  }
});

// =====================
// Get order by ID
// =====================
router.get('/:id', async (req, res) => {
  try {
    const orderId = req.params.id;
    const [rows] = await db.promise().query(
      `SELECT * FROM orders WHERE id = ?`,
      [orderId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const order = rows[0];
    
    // Parse items if they're stored as JSON string
    try {
      if (typeof order.items === 'string') {
        order.items = JSON.parse(order.items);
      }
    } catch (e) {
      console.warn(`Failed to parse items for order ${order.id}:`, e.message);
    }

    return res.json({
      success: true,
      order: order
    });
  } catch (error) {
    console.error('❌ Error fetching order:', error);
    return res.status(500).json({ 
      error: 'Failed to fetch order',
      details: error.message || 'Unknown error'
    });
  }
});

// =====================
// Get all orders (Admin only)
// =====================
router.get('/', async (req, res) => {
  try {
    if (!req.session.isAdmin) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const [results] = await db.promise().query(
      'SELECT * FROM orders ORDER BY created_at DESC'
    );

    const orders = results.map(order => {
      try {
        if (typeof order.items === 'string') {
          order.items = JSON.parse(order.items);
        }
      } catch (e) {
        console.warn(`Failed to parse items for order ${order.id}:`, e.message);
      }
      return order;
    });

    return res.json({
      success: true,
      orders: orders
    });
  } catch (error) {
    console.error('❌ Error fetching orders:', error);
    return res.status(500).json({ 
      error: 'Failed to retrieve orders',
      details: error.message || 'Unknown error'
    });
  }
});

// =====================
// Update order status (Admin only)
// =====================
router.put('/:id/status', async (req, res) => {
  try {
    if (!req.session.isAdmin) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const orderId = req.params.id;
    const { status } = req.body;

    if (!['pending', 'processing', 'shipped', 'delivered', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }

    const [result] = await db.promise().query(
      `UPDATE orders 
       SET status = ?, 
           updated_at = NOW() 
       WHERE id = ?`,
      [status, orderId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    return res.json({
      success: true,
      message: 'Order status updated successfully'
    });
  } catch (error) {
    console.error('❌ Error updating order status:', error);
    return res.status(500).json({ 
      error: 'Failed to update order status',
      details: error.message || 'Unknown error'
    });
  }
});

// =====================
// Delete an order (Admin only)
// =====================
router.delete('/:id', async (req, res) => {
  try {
    if (!req.session.isAdmin) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const orderId = req.params.id;
    const [result] = await db.promise().query(
      'DELETE FROM orders WHERE id = ?',
      [orderId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    return res.json({
      success: true,
      message: 'Order deleted successfully'
    });
  } catch (error) {
    console.error('❌ Error deleting order:', error);
    return res.status(500).json({ 
      error: 'Failed to delete order',
      details: error.message || 'Unknown error'
    });
  }
});

module.exports = router;