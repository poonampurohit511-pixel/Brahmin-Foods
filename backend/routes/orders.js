// routes/orders.js
const express = require('express');
const router = express.Router();
const db = require('../db'); // Ensure this path is correct and db.js exports a promise-compatible connection
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { notifyNewOrder } = require("../services/email");
const { sendWhatsAppNotification } = require("../services/whatsapp");


if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
  console.error("FATAL APPLICATION STARTUP ERROR: RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not defined in environment variables!");
}

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

const safeParseFloat = (value, fallback = 0) => {
  if (value === undefined || value === null) return fallback;
  const num = parseFloat(value);
  return isNaN(num) ? fallback : num;
};

const query = async (sql, values = []) => {
  const [rows] = await db.promise().query(sql, values);
  return rows;
};

const getIndiaMysqlNow = () => {
  const indiaOffsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(Date.now() + indiaOffsetMs).toISOString().slice(0, 19).replace('T', ' ');
};

const validateCouponForOrder = async (couponCode, subtotal) => {
  const code = String(couponCode || '').trim().toUpperCase();
  if (!code) return { code: null, discount: 0 };

  const rows = await query(
    `SELECT * FROM admin_coupons
     WHERE UPPER(code) = ?
       AND enabled = 1
       AND (expires_at IS NULL OR expires_at >= ?)
       AND (usage_limit IS NULL OR usage_count < usage_limit)
     LIMIT 1`,
    [code, getIndiaMysqlNow()]
  );
  if (!rows.length) {
    const error = new Error('Coupon is invalid, expired, disabled, or fully used.');
    error.status = 400;
    throw error;
  }

  const coupon = rows[0];
  const amount = Number(subtotal || 0);
  const value = Number(coupon.discount_value || 0);
  const discount = coupon.discount_type === 'flat'
    ? Math.min(amount, value)
    : Math.min(amount, Math.round((amount * value) / 100));

  return { id: coupon.id, code: coupon.code, discount };
};

// Updated validateOrderData with more robust checks and logging
const validateOrderData = (data) => {
  console.log("validateOrderData: Validating Order Data (first 500 chars):", JSON.stringify(data, null, 2).substring(0, 500) + "...");
  if (!data) return 'OrderDetails object (data) is missing.';

  if (!data.items || !Array.isArray(data.items) || data.items.length === 0) return 'Items are required and must be a non-empty array.';
  for (const item of data.items) {
    if (!item.name || String(item.name).trim() === '' || (item.price === undefined || item.price === null) || (item.quantity === undefined || item.quantity === null) ) {
        return `Each item must have name, price, and quantity. Problem item: ${JSON.stringify(item)}`;
    }
    if (isNaN(safeParseFloat(item.price, NaN)) || isNaN(parseInt(item.quantity, 10))) { // Use NaN as fallback for isNaN check
        return `Item price and quantity must be valid numbers. Problem item: ${JSON.stringify(item)}`;
    }
    if (parseInt(item.quantity, 10) <=0) return `Item quantity must be positive. Problem item: ${JSON.stringify(item)}`;
  }

  if (!data.customerInfo) return 'Customer information (customerInfo object) is required.';
  const ci = data.customerInfo; // Alias for easier access
  if (!ci.name || String(ci.name).trim() === '') return 'Customer name is required.';
  if (!ci.phone || !/^[6-9][0-9]{9}$/.test(String(ci.phone).trim())) return 'Valid 10-digit customer phone is required.';
  if (!ci.address || String(ci.address).trim() === '') return 'Customer address is required.';
  if (!ci.city || String(ci.city).trim() === '') return 'Customer city is required.';
  if (!ci.state || String(ci.state).trim() === '') return 'Customer state is required.';
  if (!ci.pincode || !/^[1-9][0-9]{5}$/.test(String(ci.pincode).trim())) return 'Valid 6-digit customer pincode is required.';

  if (data.total === undefined || data.total === null || isNaN(safeParseFloat(data.total, NaN)) || safeParseFloat(data.total) < 0) {
      return `Total amount is invalid or missing. Received: ${data.total}`;
  }
  if (!data.deliveryType || String(data.deliveryType).trim() === '') return 'Delivery type is required.';

  if (data.totalWeightInKg === undefined || data.totalWeightInKg === null || isNaN(safeParseFloat(data.totalWeightInKg, NaN))) {
    console.warn("validateOrderData: Warning: totalWeightInKg is missing or not a number in orderDetails. This might cause issues if DB expects a number.");
    // Depending on your DB schema for 'weight', this might need to be an error:
    // return 'Total weight (totalWeightInKg) is required and must be a number.';
  }
  console.log("validateOrderData: Order Data Validation Passed.");
  return null; // Indicates no errors
};


// =========================================================================
// Endpoint 1: Create Razorpay Order (Client calls this first in checkout)
// =========================================================================
router.post('/create-razorpay-order', async (req, res) => {
  try {
    const { amount, currency = "INR" } = req.body;

    console.log(`💳 /create-razorpay-order: Request received. Amount: ${amount}, Currency: ${currency}`);

    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      console.error("FATAL /create-razorpay-order: Razorpay Key ID or Secret is not configured on the server!");
      return res.status(500).json({ success: false, error: "Payment gateway configuration error on server." });
    }
    if (!amount || isNaN(parseFloat(amount)) || parseFloat(amount) <= 0) {
      console.warn("/create-razorpay-order: Invalid amount received:", amount);
      return res.status(400).json({ success: false, error: 'Valid amount is required and must be a positive number (in paise).' });
    }

    const options = {
      amount: Math.round(safeParseFloat(amount)),
      currency: currency,
      receipt: `receipt_temp_${Date.now()}`,
      notes: {
        description: `Payment for Brahmin Foods Order (Pending finalization)`
      }
    };
    console.log("💰 /create-razorpay-order: Razorpay order creation options:", JSON.stringify(options));

    const razorpayOrder = await razorpay.orders.create(options);

    if (!razorpayOrder || !razorpayOrder.id) {
      console.error("❌ /create-razorpay-order: Razorpay order creation API call failed. Response:", JSON.stringify(razorpayOrder));
      throw new Error('Razorpay order creation failed. No order ID returned from Razorpay API.');
    }

    console.log("✅ /create-razorpay-order: Razorpay order created successfully (NO DB INSERT YET):", JSON.stringify(razorpayOrder));

    return res.json({
      success: true,
      message: "Razorpay order created. Proceed with payment.",
      razorpay_order_id: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      key: process.env.RAZORPAY_KEY_ID
    });

  } catch (error) {
    console.error("❌ /create-razorpay-order: Error in route handler:", error.message);
    console.error(error.stack);
    if (error.error && error.error.description) { // For Razorpay specific errors
        console.error("Razorpay API Error Details:", error.error.description, "Field:", error.error.field, "Source:", error.error.source, "Step:", error.error.step, "Reason:", error.error.reason);
        return res.status(error.statusCode || 500).json({
            success: false,
            error: "Failed to create Razorpay payment order.",
            details: error.error.description
        });
    }
    return res.status(500).json({
      success: false,
      error: "Failed to create Razorpay payment order due to an internal server error.",
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal error occurred.'
    });
  }
});


// ======================================================================================
// Endpoint 2: Confirm Payment and Save Order (Client calls this after successful RZP payment)
// ======================================================================================
router.post('/confirm-and-save', async (req, res) => {
  const {
    orderDetails,
    razorpay_payment_id,
    razorpay_order_id,
    razorpay_signature
  } = req.body;

  console.log("\n------- /api/orders/confirm-and-save: INCOMING REQUEST -------");
  console.log("Timestamp:", new Date().toISOString());
  console.log("Full req.body (first 1000 chars):", JSON.stringify(req.body, null, 2).substring(0,1000) + (JSON.stringify(req.body).length > 1000 ? "..." : ""));

  if (!orderDetails) {
    console.error("/confirm-and-save: orderDetails is missing in request body!");
  } else {
    console.log("Extracted orderDetails.customerInfo:", orderDetails.customerInfo ? JSON.stringify(orderDetails.customerInfo, null, 2) : "MISSING");
    console.log("Extracted orderDetails.items (count):", (orderDetails.items) ? orderDetails.items.length : "MISSING");
    console.log("Extracted orderDetails.items (first item if exists):", (orderDetails.items && orderDetails.items.length > 0) ? JSON.stringify(orderDetails.items[0], null, 2) : "No items or MISSING");
    console.log("Extracted orderDetails.total:", orderDetails.total);
    console.log("Extracted orderDetails.totalWeightInKg:", orderDetails.totalWeightInKg);
    console.log("Extracted orderDetails.deliveryType:", orderDetails.deliveryType);
    console.log("Extracted orderDetails.courierPreference:", orderDetails.courierPreference);
  }
  console.log("Extracted razorpay_payment_id from body:", razorpay_payment_id);
  console.log("Extracted razorpay_order_id from body:", razorpay_order_id);
  console.log("Extracted razorpay_signature from body (first 10 chars):", String(razorpay_signature || "").substring(0,10) + "...");
  console.log("-------------------------------------------------------------");


  // --- 1. Basic Validation & Security Checks ---
  if (!razorpay_payment_id || !razorpay_order_id || !orderDetails) {
    console.error("/confirm-and-save: Validation Error: Missing required payment or order details from request.");
    return res.status(400).json({ success: false, error: 'Missing required payment or order details fields.' });
  }

  // Check if this is a COD order or Online payment
  const isCODOrder = String(razorpay_payment_id).startsWith('COD_');
  console.log(`/confirm-and-save: Payment Type: ${isCODOrder ? 'CASH ON DELIVERY (COD)' : 'ONLINE (Razorpay)'}`);

  // --- 2. Verify Razorpay Signature (skip for COD) ---
  if (!isCODOrder) {
    if (!razorpay_signature) {
      console.error("/confirm-and-save: Razorpay signature missing for online payment.");
      return res.status(400).json({ success: false, error: 'Razorpay signature is required for online payments.' });
    }
    
    if (!process.env.RAZORPAY_KEY_SECRET) {
      console.error("FATAL /confirm-and-save: RAZORPAY_KEY_SECRET is not defined!");
      return res.status(500).json({ success: false, error: "Server configuration error: Payment secret missing." });
    }
    
    const bodyToVerify = razorpay_order_id + "|" + razorpay_payment_id;
    let generated_signature;
    try {
      generated_signature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(bodyToVerify.toString())
        .digest('hex');
      console.log("/confirm-and-save: Signature Verification: bodyToVerify='{}', Generated='{}', Received='{}'", bodyToVerify, generated_signature.substring(0,10)+"...", String(razorpay_signature).substring(0,10)+"...");
    } catch (sigError) {
       console.error("❌ /confirm-and-save: Error generating signature for verification:", sigError);
       console.error(sigError.stack);
       return res.status(500).json({ success: false, error: 'Internal error during payment verification signature generation.' });
    }

    if (generated_signature !== razorpay_signature) {
      console.warn("🚫 /confirm-and-save: Payment verification failed: Signature mismatch.");
      return res.status(400).json({ success: false, error: 'Invalid payment signature. Payment not confirmed.' });
    }
    console.log("✅ /confirm-and-save: Razorpay signature verified successfully.");
  } else {
    console.log("✅ /confirm-and-save: COD order - skipping Razorpay signature verification.");
  }

  // --- 3. Validate Order Data from Client ---
  console.log("/confirm-and-save: Validating orderDetails structure received from client...");
  const validationError = validateOrderData(orderDetails);
  if (validationError) {
    console.warn("🚫 /confirm-and-save: Order data validation failed POST-PAYMENT:", validationError);
    console.warn("/confirm-and-save: Offending orderDetails for validation:", JSON.stringify(orderDetails, null, 2));
    return res.status(400).json({
      success: false,
      error: `Order data validation failed: ${validationError}. Payment ID: ${razorpay_payment_id}. Please contact support.`,
    });
  }
  console.log("✅ /confirm-and-save: orderDetails validated successfully by server.");

  // --- 4. Save Order to Database ---
  try {
    const {
      items, subtotal, shipping, total, totalWeightInKg,
      customerInfo, deliveryType, paymentMethod, courierPreference, coupon
    } = orderDetails;

    const cName = customerInfo.name ? String(customerInfo.name).trim() : null;
    const cPhone = customerInfo.phone ? String(customerInfo.phone).trim() : null;
    const cAddress = customerInfo.address ? String(customerInfo.address) : null;
    const cCity = customerInfo.city ? String(customerInfo.city).trim() : null;
    const cState = customerInfo.state ? String(customerInfo.state).trim() : null;
    const cPincode = customerInfo.pincode ? String(customerInfo.pincode).trim() : null;

    if (!cName || !cPhone || !cAddress || !cCity || !cState || !cPincode) {
        console.error("/confirm-and-save: CRITICAL VALIDATION FAIL: One or more customerInfo sub-fields are null/missing AFTER destructuring/trimming. This indicates an issue in data passed or validateOrderData.");
        console.error("Customer Info Sub-fields:", {cName, cPhone, cAddressPresent: !!cAddress, cCity, cState, cPincode });
        return res.status(500).json({ success: false, error: `Internal server error: Incomplete customer data for DB. RZP Payment ID: ${razorpay_payment_id}`});
    }

    let serializedItems;
    try {
      serializedItems = JSON.stringify(items);
    } catch (e) {
      console.error('❌ /confirm-and-save: Invalid items format during order save. Cannot stringify items:', e.message);
      console.error("Received items that failed stringify:", items);
      return res.status(400).json({ success: false, error: `Invalid items format, cannot process. Payment ID: ${razorpay_payment_id}. Contact support.` });
    }

    const validCoupon = await validateCouponForOrder(coupon && coupon.code, subtotal);
    const expectedTotal = safeParseFloat(subtotal) + safeParseFloat(shipping) - safeParseFloat(validCoupon.discount);
    if (Math.abs(expectedTotal - safeParseFloat(total)) > 1) {
      return res.status(400).json({ success: false, error: 'Order total does not match coupon/shipping calculation.' });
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
    `; // Using NOW() for milliseconds precision if DB supports

    const values = [
      cName, cPhone, cAddress, cCity, cState, cPincode,
      serializedItems,
      safeParseFloat(subtotal),
      safeParseFloat(shipping),
      safeParseFloat(total),
      safeParseFloat(totalWeightInKg, 0.5),
      deliveryType,
      courierPreference || null,
      paymentMethod || 'Online - Razorpay',
      isCODOrder ? 'pending' : 'completed', // COD orders start as pending, Online orders are completed
      'Processing',
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature || 'N/A'
    ];

    console.log("📦 /confirm-and-save: Attempting to insert confirmed order into DB.");
    console.log("📦 SQL Query (first 200 chars):", sql.substring(0, 200) + "...");
    console.log("📦 SQL Values array (Count: " + values.length + " - PLEASE CHECK COUNT (should be 19) AND TYPES):", values.map(v => ({ value_sample: (typeof v === 'string' && v.length > 30) ? v.substring(0,30)+"..." : v, type: typeof v, is_null_or_undefined: v === null || v === undefined })) );


    // Assuming db.promise().query() returns [results, fields]
    const [result] = await db.promise().query(sql, values); // or const [result, fields] if you need fields

    if (!result || result.insertId === undefined || result.affectedRows !== 1) {
        console.error("❌ /confirm-and-save: DB insert failed or did not return expected result. RZP Payment ID:", razorpay_payment_id);
        console.error("DB Insert Result (Full):", JSON.stringify(result));
        throw new Error(`Database operation failed to save confirmed order for RZP Payment ID: ${razorpay_payment_id}. DB Result: ${JSON.stringify(result)}`);
    }

    const internalDbOrderId = result.insertId;

    if (validCoupon.id) {
      await query('UPDATE admin_coupons SET usage_count = usage_count + 1 WHERE id = ?', [validCoupon.id]);
    }

    // ✅ Send notifications in background (non-blocking) - don't wait for them
    console.log(`\n${'='.repeat(60)}`);
    console.log(`📧 ATTEMPTING TO SEND EMAIL FOR ORDER #${internalDbOrderId}`);
    console.log(`${'='.repeat(60)}`);
    console.log(`   Customer: ${customerInfo.name}`);
    console.log(`   Email Addresses: ${process.env.ADMIN_EMAIL}`);
    console.log(`   Mailtrap Host: ${process.env.MAILTRAP_HOST}`);
    
    // Email notification - INLINE CALL WITH ERROR HANDLING
    (async () => {
      try {
        console.log(`📧 Calling notifyNewOrder...`);
        await notifyNewOrder({
          id: internalDbOrderId,
          customer_name: customerInfo.name,
          phone: customerInfo.phone,
          address: `${customerInfo.address}, ${customerInfo.city}`,
          items: items,
          total_price: safeParseFloat(total),
          delivery_type: deliveryType
        });
        console.log(`✅ EMAIL NOTIFICATION SENT FOR ORDER #${internalDbOrderId}`);
      } catch (emailErr) {
        console.error(`❌ EMAIL FAILED FOR ORDER #${internalDbOrderId}:`);
        console.error(`   Message: ${emailErr.message}`);
        console.error(`   Code: ${emailErr.code}`);
        console.error(emailErr);
      }
    })();

    // WhatsApp notification
    console.log(`📱 Triggering WhatsApp notification for order #${internalDbOrderId}...`);
    sendWhatsAppNotification({
      id: internalDbOrderId,
      customer_name: customerInfo.name,
      phone: customerInfo.phone,
      address: `${customerInfo.address}, ${customerInfo.city}`,
      items: items,
      total_price: safeParseFloat(total),
      delivery_type: deliveryType
    }).then(() => {
      console.log(`✅ WhatsApp notification queued for order #${internalDbOrderId}`);
    }).catch(whatsappErr => {
      console.error(`❌ WhatsApp notification error for order #${internalDbOrderId}:`, whatsappErr.message);
      console.error(whatsappErr.stack);
    });

    // Return response immediately without waiting for notifications
    return res.status(201).json({
      success: true,
      message: 'Order saved successfully.',
      internalOrderId: internalDbOrderId
    });

  } catch (error) {
    console.error('❌ DB Save Error:', error.message);
    return res.status(error.status || 500).json({ success: false, error: error.status ? error.message : 'Error saving order.' });
  }
});

 




// ==============================================================
// Get order by ID (Public or for customer after payment)
// ==============================================================
router.get('/:id', async (req, res) => {
  try {
    const orderId = req.params.id;
    console.log(`ℹ️ /orders/:id : Request to fetch order with ID: ${orderId}`);
    if (isNaN(parseInt(orderId, 10))) {
      console.warn(`⚠️ /orders/:id : Invalid order ID format received: ${orderId}`);
      return res.status(400).json({ error: 'Invalid order ID format.' });
    }

    const [rows] = await db.promise().query( // Destructure to get only rows (results)
      `SELECT id, customer_name, phone, address, city, state, pincode, items,
              subtotal, shipping, total_price, weight,
              order_status, payment_method, payment_status,
              delivery_type, courier_preference,
              razorpay_payment_id, razorpay_order_id,
              DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') as created_at_formatted 
              -- Example of formatting date if needed, or use dateStrings: true
       FROM orders WHERE id = ?`,
      [orderId]
    );

    if (!rows || rows.length === 0) {
      console.log(`ℹ️ /orders/:id : Order with ID ${orderId} not found.`);
      return res.status(404).json({ error: `Order with ID ${orderId} not found.` });
    }

    const order = rows[0];
    console.log(`✅ /orders/:id : Order ${orderId} fetched successfully.`);

    try {
      if (order.items && typeof order.items === 'string') {
        order.items = JSON.parse(order.items);
      } else if (!Array.isArray(order.items)) {
        console.warn(`⚠️ /orders/:id : Items for order ${order.id} was not a parsable JSON string or not an array after potential parse, setting to empty array. Original type: ${typeof order.items}`);
        order.items = [];
      }
    } catch (e) {
      console.warn(`⚠️ /orders/:id : Failed to parse items for order ${order.id} during public fetch:`, e.message);
      console.warn("Original items string that failed parsing:", order.items);
      order.items = [];
    }

    return res.json({
      success: true,
      order: order
    });
  } catch (error) {
    console.error(`❌ /orders/:id : Error fetching order (ID: ${req.params.id}):`, error.message);
    console.error(error.stack);
    return res.status(500).json({
      error: 'Failed to fetch order details.',
      details: process.env.NODE_ENV === 'development' ? error.message : 'An internal server error occurred.'
    });
  }
});

module.exports = router;

