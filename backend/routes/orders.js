// routes/orders.js
const express = require('express');
const router = express.Router();
const db = require('../db'); // This will now be the promise-enabled pool from the corrected db.js
const Razorpay = require('razorpay');
const crypto = require('crypto');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// --- Temporary Store (DEMO ONLY - REPLACE WITH REDIS/DB FOR PRODUCTION) ---
const temporaryCheckoutStore = {
    data: {},
    set: function(key, value, ttl = 900000) { // 15 minutes
        this.data[key] = { value, expires: Date.now() + ttl };
        console.log(`[TempStore] SET: ${key}`);
    },
    get: function(key) {
        const entry = this.data[key];
        if (entry) {
            if (Date.now() < entry.expires) {
                console.log(`[TempStore] GET: ${key}`);
                return entry.value;
            } else {
                console.log(`[TempStore] GET EXPIRED: ${key}`);
                delete this.data[key]; return null;
            }
        }
        console.log(`[TempStore] GET NOT FOUND: ${key}`);
        return null;
    },
    delete: function(key) {
        console.log(`[TempStore] DELETE: ${key}`);
        delete this.data[key];
    }
};
setInterval(() => { // Basic cleanup
    const now = Date.now(); let cleanedCount = 0;
    for (const key in temporaryCheckoutStore.data) {
        if (temporaryCheckoutStore.data[key] && temporaryCheckoutStore.data[key].expires < now) {
            delete temporaryCheckoutStore.data[key]; cleanedCount++;
        }
    }
    if (cleanedCount > 0) console.log(`[TempStore Cleanup] Removed ${cleanedCount} expired entries.`);
}, 5 * 60 * 1000);
// --- END Temporary Store ---

const safeParseFloat = (value, fallback = 0) => {
  const num = parseFloat(value);
  return isNaN(num) ? fallback : num;
};

const validateCheckoutDetails = (data) => {
  if (!data.items || !Array.isArray(data.items) || data.items.length === 0) return 'Items are required.';
  for (const item of data.items) {
    if (!item.name || (item.price === undefined) || !item.quantity) return 'Item missing name, price, or quantity.';
    if (isNaN(parseFloat(item.price)) || isNaN(parseInt(item.quantity))) return 'Item price/quantity not numbers.';
    if (parseFloat(item.price) < 0 || parseInt(item.quantity) <=0 ) return 'Item price/quantity invalid values.';
  }
  if (!data.customerInfo) return 'Customer information is required.';
  if (!data.customerInfo.name || data.customerInfo.name.trim().length < 3) return 'Customer name (min 3 chars) required.';
  if (!data.customerInfo.phone || !/^[6-9][0-9]{9}$/.test(data.customerInfo.phone.trim())) return 'Valid 10-digit phone required.';
  if (!data.customerInfo.address || data.customerInfo.address.trim().length < 10) return 'Address (min 10 chars) required.';
  if (data.total === undefined || isNaN(safeParseFloat(data.total, -1)) || safeParseFloat(data.total, -1) < 0) return 'Total amount invalid.';
   if (data.total === 0 && data.items.length > 0) return 'Total cannot be zero for a non-empty cart.';
  if (!data.deliveryType || data.deliveryType.trim() === '') return 'Delivery type required.';
  return null;
};

// STEP 1: Initiate Payment
router.post('/initiate-payment', async (req, res) => {
  const { checkoutDetails, transactionReferenceId } = req.body;
  console.log(`[API /initiate-payment] TRID: ${transactionReferenceId}`);

  if (!checkoutDetails || !transactionReferenceId) {
    return res.status(400).json({ success: false, message: "Missing details or transaction ID." });
  }
  const validationError = validateCheckoutDetails(checkoutDetails);
  if (validationError) {
    console.warn("[API /initiate-payment] Validation failed:", validationError);
    return res.status(400).json({ success: false, message: validationError });
  }

  try {
    temporaryCheckoutStore.set(transactionReferenceId, checkoutDetails);
    const options = {
      amount: Math.round(safeParseFloat(checkoutDetails.total) * 100),
      currency: "INR", receipt: transactionReferenceId,
      notes: { description: `Payment for Brahmin Foods Txn: ${transactionReferenceId}` }
    };
    const razorpayOrder = await razorpay.orders.create(options);
    if (!razorpayOrder || !razorpayOrder.id) {
      temporaryCheckoutStore.delete(transactionReferenceId);
      throw new Error('Razorpay order creation failed.');
    }
    console.log("[API /initiate-payment] Rzp order created:", razorpayOrder.id);
    return res.json({
      success: true, message: "Payment initiation successful.",
      razorpay_order_id: razorpayOrder.id, amount: razorpayOrder.amount,
      currency: razorpayOrder.currency, key_id: process.env.RAZORPAY_KEY_ID
    });
  } catch (error) {
    console.error("[API /initiate-payment] Error:", error.message, error.stack);
    temporaryCheckoutStore.delete(transactionReferenceId);
    const errMsg = (error.error && error.error.description) ? error.error.description : "Failed to create Razorpay order.";
    return res.status(error.statusCode || 500).json({ success: false, message: errMsg });
  }
});

// STEP 2: Complete Payment & Create Order
router.post('/complete-payment', async (req, res) => {
  const { razorpay_payment_id, razorpay_order_id, razorpay_signature, transactionReferenceId } = req.body;
  console.log(`[API /complete-payment] TRID: ${transactionReferenceId}, RzpPymtID: ${razorpay_payment_id}`);

  if (!process.env.RAZORPAY_KEY_SECRET) {
    console.error("FATAL: RAZORPAY_KEY_SECRET not defined!");
    return res.status(500).json({ success: false, message: "Server config error."});
  }
  if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature || !transactionReferenceId) {
    return res.status(400).json({ success: false, message: 'Missing payment/transaction fields.' });
  }

  const checkoutDetails = temporaryCheckoutStore.get(transactionReferenceId);
  if (!checkoutDetails) {
    console.warn(`[API /complete-payment] No checkout details for TRID: ${transactionReferenceId}. Checking DB.`);
    // Idempotency check: If temp data is gone, maybe order was already processed.
    const [existingOrderRows] = await db.query("SELECT id, razorpay_payment_id FROM orders WHERE transaction_reference_id = ?", [transactionReferenceId]);
    if (existingOrderRows && existingOrderRows.length > 0) {
        console.log(`[API /complete-payment] Order for TRID ${transactionReferenceId} already processed. DB Order ID: ${existingOrderRows[0].id}`);
        return res.json({ 
            success: true, 
            message: "Order already processed.", 
            orderId: existingOrderRows[0].id, 
            paymentId: existingOrderRows[0].razorpay_payment_id || razorpay_payment_id // Use stored or current
        });
    }
    return res.status(404).json({ success: false, message: "Checkout session not found/expired. Try initiating payment again." });
  }

  try {
    const bodyToVerify = razorpay_order_id + "|" + razorpay_payment_id;
    const generated_signature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(bodyToVerify).digest('hex');

    if (generated_signature !== razorpay_signature) {
      console.warn(`[API /complete-payment] Signature mismatch for TRID: ${transactionReferenceId}.`);
      return res.status(400).json({ success: false, message: 'Invalid payment signature.' });
    }
    console.log(`[API /complete-payment] Signature verified for TRID: ${transactionReferenceId}.`);

    const fetchedRazorpayOrder = await razorpay.orders.fetch(razorpay_order_id);
    if (!fetchedRazorpayOrder) throw new Error("Failed to fetch order from payment gateway.");
    console.log(`[API /complete-payment] Fetched Rzp Order: Status: ${fetchedRazorpayOrder.status}, Receipt: ${fetchedRazorpayOrder.receipt}`);

    if (fetchedRazorpayOrder.receipt !== transactionReferenceId) throw new Error("Receipt ID mismatch.");
    if (fetchedRazorpayOrder.amount_paid !== Math.round(safeParseFloat(checkoutDetails.total) * 100)) throw new Error("Amount mismatch.");
    if (fetchedRazorpayOrder.status !== 'paid') throw new Error(`Payment not 'paid'. Status: ${fetchedRazorpayOrder.status}`);

    console.log(`[API /complete-payment] Verifications passed for TRID: ${transactionReferenceId}. Creating DB order.`);
    const { items, subtotal, shipping, total, customerInfo, deliveryType, paymentMethod, weight } = checkoutDetails;
    let serializedItems = JSON.stringify(items);

    // Secondary idempotency check before inserting
    const [checkExistingRows] = await db.query("SELECT id, razorpay_payment_id FROM orders WHERE transaction_reference_id = ?", [transactionReferenceId]);
    if (checkExistingRows && checkExistingRows.length > 0) {
        console.log(`[API /complete-payment] Idempotency: Order for TRID ${transactionReferenceId} already in DB (ID: ${checkExistingRows[0].id}).`);
        temporaryCheckoutStore.delete(transactionReferenceId); // Clean up temp store
        return res.json({ 
            success: true, 
            message: 'Order already processed.', 
            orderId: checkExistingRows[0].id, 
            paymentId: checkExistingRows[0].razorpay_payment_id || razorpay_payment_id 
        });
    }

    const sql = `
      INSERT INTO orders (
        customer_name, phone, address, items,
        subtotal, shipping, total_price, weight,
        delivery_type, payment_method,
        payment_status, order_status, 
        transaction_reference_id, razorpay_order_id, razorpay_payment_id, razorpay_signature,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW()) 
    `; // 16 placeholders before NOW()s
    
    const values = [
      customerInfo.name.trim(), customerInfo.phone.trim(), customerInfo.address, serializedItems,
      safeParseFloat(subtotal), safeParseFloat(shipping), safeParseFloat(total), safeParseFloat(weight, 0.1),
      deliveryType, paymentMethod || 'Online', 'completed', 'Processing', 
      transactionReferenceId, razorpay_order_id, razorpay_payment_id, razorpay_signature
    ];

    const [result] = await db.query(sql, values); // This will now use the promise-based query
    if (!result || !result.insertId || result.affectedRows !== 1) {
        // This is a critical error state: payment succeeded, signature verified, but DB insert failed.
        // Log thoroughly and alert for manual intervention.
        console.error(`[API /complete-payment] CRITICAL: DB insert failed for TRID ${transactionReferenceId} AFTER successful payment verification. Result:`, result);
        throw new Error("DB operation failed to create order post-payment. Please contact support with your transaction reference ID.");
    }
    const newDbOrderId = result.insertId;
    console.log(`[API /complete-payment] ✅ DB Order created: ${newDbOrderId} for TRID: ${transactionReferenceId}.`);
    temporaryCheckoutStore.delete(transactionReferenceId); // Clean up temp store

    return res.json({
      success: true, message: 'Payment verified & order created.',
      orderId: newDbOrderId, paymentId: razorpay_payment_id
    });

  } catch (error) {
    console.error(`[API /complete-payment] Error TRID ${transactionReferenceId}:`, error.message, error.stack);
    // If the error is "DB operation failed...", the temp data might still be useful for manual recovery.
    // Consider not deleting temp data for specific critical errors.
    const errorDetail = (process.env.NODE_ENV === 'development' && error.message) ? error.message : 'Please contact support if payment was deducted.';
    return res.status(500).json({
      success: false, message: "Failed to complete order due to internal error.",
      details: errorDetail, transactionReferenceId, razorpayPaymentId: razorpay_payment_id
    });
  }
});

// Get order by ID
router.get('/:id', async (req, res) => {
  try {
    const orderId = req.params.id;
    if (isNaN(parseInt(orderId, 10))) return res.status(400).json({ error: 'Invalid order ID.' });
    
    const [rows] = await db.query( // This will now use the promise-based query
      `SELECT id, customer_name, address, items, subtotal, shipping, total_price, weight, 
              order_status AS status, payment_method, payment_status, delivery_type, 
              transaction_reference_id, razorpay_order_id, razorpay_payment_id, created_at 
       FROM orders WHERE id = ?`, [orderId]
    );
    if (!rows || rows.length === 0) return res.status(404).json({ error: `Order ${orderId} not found.` });

    const order = rows[0];
    try {
      if (order.items && typeof order.items === 'string') order.items = JSON.parse(order.items);
      else if (!Array.isArray(order.items)) order.items = []; 
    } catch (e) {
      console.warn(`[API /orders/:id] Failed to parse items for order ${order.id}:`, e.message);
      order.items = []; 
    }
    return res.json({ success: true, order });
  } catch (error) {
    console.error(`[API /orders/:id] Error fetching order ${req.params.id}:`, error.message, error.stack);
    return res.status(500).json({ error: 'Failed to fetch order.' });
  }
});

module.exports = router;