const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();
const db = require('../db');

// Admin credentials (Using environment variables is better than hardcoding)
const ADMIN_USERNAME = 'admin';
// Generate this hash once: console.log(bcrypt.hashSync('your_secure_password', 12));
const ADMIN_PASSWORD_HASH = '$2b$12$JZl9Acv6F9vu9HsbRYxrk.kAHqx87zeO3igEBRyMdcQqs4Lp5t.Ge'; // Default if not in .env

// Session verification middleware for all admin routes except login/logout
router.use((req, res, next) => {
  if (req.path === '/login' || req.path === '/logout') {
    return next();
  }
  if (req.session && req.session.isAdmin) {
    return next();
  }
  console.warn('🚫 Admin Route: Unauthorized access attempt to', req.path);
  return res.status(403).json({ error: 'Unauthorized. Please login.' });
});

// 🔐 Login Route
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    if (username !== ADMIN_USERNAME) {
      console.warn(`Login attempt failed for username: ${username} (username mismatch)`);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const match = await bcrypt.compare(password, ADMIN_PASSWORD_HASH);
    if (!match) {
      console.warn(`Login attempt failed for username: ${username} (password mismatch)`);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    req.session.isAdmin = true;
    req.session.adminUsername = username;
    console.log('✅ Admin login successful, session ID:', req.sessionID, 'User:', username);
    res.json({ message: 'Login successful', isAdmin: true, username: username });
  } catch (error) {
    console.error('❌ Login error:', error);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
});

// 🚪 Logout Route
router.post('/logout', (req, res) => {
  req.session.destroy(err => {
    if (err) {
      console.error('❌ Logout error:', err);
      return res.status(500).json({ error: 'Logout failed. Please try again.' });
    }
    // res.clearCookie('sid'); // The store should handle session removal. Cookie will expire.
    // For SameSite=None, secure=true cookies, explicitly clearing might be needed in some proxy setups.
    // If using default cookie name 'connect.sid' and default path '/', it's often handled.
    // If 'sid' is custom, ensure cookie options match for clearing if needed.
    console.log('✅ Admin logout successful, session ID:', req.sessionID);
    res.json({ message: 'Logged out successfully.' });
  });
});

// 📦 Get All Orders (Admin only)
router.get('/orders', async (req, res) => { // Changed to async for potential promise use
  const query = `
    SELECT 
      id, customer_name, phone, address, items,
      subtotal, shipping, total_price, weight, status,
      payment_method, payment_status, razorpay_order_id, razorpay_payment_id,
      delivery_type, created_at, updated_at
    FROM orders 
    ORDER BY created_at DESC
  `;

  try {
    // Using the promisified version from db.js
    const [results] = await db.promise().query(query);

    if (!results) {
      console.warn('⚠️ No orders found or query returned null/undefined.');
      return res.status(200).json([]); // Return empty array if no orders
    }

    const modifiedResults = results.map(order => {
      let parsedItemsArray = [];
      if (order.items && typeof order.items === 'string') {
        try {
          let tempItems = order.items;
          // Handle potential double (or more) stringification, though single is expected
          // This loop is a safeguard; ideally, items are stored as a single JSON string.
          let parseAttempts = 0;
          while (typeof tempItems === 'string' && parseAttempts < 3) { // Limit attempts
            tempItems = JSON.parse(tempItems);
            parseAttempts++;
          }

          if (Array.isArray(tempItems)) {
            parsedItemsArray = tempItems;
          } else {
            console.warn(`⚠️ Items for order ID ${order.id} parsed but was not an array:`, tempItems);
          }
        } catch (e) {
          console.warn(`❌ Failed to parse items for order ID ${order.id}: "${e.message}". Original items string: "${order.items.substring(0, 100)}..."`);
        }
      } else if (Array.isArray(order.items)) {
        parsedItemsArray = order.items; // Already an array
      } else if (order.items) { // Exists but not string or array
        console.warn(`⚠️ Items for order ID ${order.id} is not a string and not an array:`, order.items);
      }

      const formattedItems = parsedItemsArray.map(item => ({
        id: item.id,
        name: typeof item.name === 'object' ? (item.name.en || item.name.name || 'Unnamed Item') : (item.name || 'Unnamed Item'),
        price: parseFloat(item.price) || 0,
        quantity: parseInt(item.quantity, 10) || 1,
        weight: item.weight || 'N/A' // Or a default weight if applicable
      }));

      return {
        ...order, // Spread original order data
        items: formattedItems, // Replace with formatted items
        // Ensure numeric fields are numbers
        subtotal: parseFloat(order.subtotal) || 0,
        shipping: parseFloat(order.shipping) || 0,
        total_price: parseFloat(order.total_price) || 0,
        weight: parseFloat(order.weight) || 0,
      };
    });

    res.setHeader('Cache-Control', 'no-store'); // Prevent client caching
    res.status(200).json(modifiedResults);

  } catch (err) {
    console.error('❌ Error fetching orders (admin):', err.message, err.stack);
    return res.status(500).json({ error: 'Failed to retrieve orders. Check server logs.' });
  }
});


// ✅ Get Single Order by ID (Admin only)
router.get('/orders/:id', async (req, res) => { // Changed to async
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }

  try {
    const [results] = await db.promise().query('SELECT * FROM orders WHERE id = ?', [orderId]);

    if (!results || results.length === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found.` });
    }

    let order = results[0];
    // Similar robust parsing for single order
    let parsedItemsArray = [];
    if (order.items && typeof order.items === 'string') {
        try {
            let tempItems = order.items;
            let parseAttempts = 0;
            while (typeof tempItems === 'string' && parseAttempts < 3) {
                tempItems = JSON.parse(tempItems);
                parseAttempts++;
            }
            if (Array.isArray(tempItems)) parsedItemsArray = tempItems;
        } catch (e) {
            console.warn(`❌ Failed to parse items for single order ID ${orderId}: "${e.message}"`);
        }
    } else if (Array.isArray(order.items)) {
        parsedItemsArray = order.items;
    }
    order.items = parsedItemsArray; // Replace with parsed array or empty if failed

    res.json(order);
  } catch (err) {
    console.error(`❌ Error fetching single order (ID: ${orderId}):`, err.message);
    return res.status(500).json({ error: 'Failed to fetch order details.' });
  }
});

// ✅ Edit/Update an order (Admin only)
router.put('/orders/:id', async (req, res) => { // Changed to async
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }
  const { items, total_price, address, status, weight, payment_status, customer_name, phone } = req.body;

  // Validate status if provided
  const validStatuses = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled', 'Payment Failed'];
  if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: `Invalid status value. Must be one of: ${validStatuses.join(', ')}` });
  }
  const validPaymentStatuses = ['pending', 'completed', 'failed', 'refunded'];
   if (payment_status && !validPaymentStatuses.includes(payment_status)) {
      return res.status(400).json({ error: `Invalid payment_status. Must be one of: ${validPaymentStatuses.join(', ')}`});
   }


  let serializedItems;
  try {
    // Items should already be an array of objects if sent from admin panel correctly
    if (items && Array.isArray(items)) {
        serializedItems = JSON.stringify(items);
    } else if (items && typeof items === 'string') {
        // If admin sends a string, try to parse it to ensure it's valid JSON array, then re-stringify
        const parsedForValidation = JSON.parse(items);
        if (!Array.isArray(parsedForValidation)) throw new Error("Items must be an array.");
        serializedItems = JSON.stringify(parsedForValidation);
    } else if (items) { // If items is present but not array or string
        return res.status(400).json({ error: 'Invalid items format. Must be an array of item objects or a JSON string representing an array.' });
    }
    // If items is not provided in req.body, serializedItems will be undefined, and we won't update it.
  } catch (e) {
    console.error('❌ Invalid items format during order update:', e.message);
    return res.status(400).json({ error: 'Invalid items format: ' + e.message });
  }

  // Build the update query dynamically based on provided fields
  const updateFields = [];
  const updateValues = [];

  if (serializedItems !== undefined) { updateFields.push('items = ?'); updateValues.push(serializedItems); }
  if (total_price !== undefined) { updateFields.push('total_price = ?'); updateValues.push(parseFloat(total_price) || 0); }
  if (address !== undefined) { updateFields.push('address = ?'); updateValues.push(address); }
  if (status !== undefined) { updateFields.push('status = ?'); updateValues.push(status); }
  if (weight !== undefined) { updateFields.push('weight = ?'); updateValues.push(parseFloat(weight) || 0); }
  if (payment_status !== undefined) { updateFields.push('payment_status = ?'); updateValues.push(payment_status); }
  if (customer_name !== undefined) { updateFields.push('customer_name = ?'); updateValues.push(customer_name); }
  if (phone !== undefined) { updateFields.push('phone = ?'); updateValues.push(phone); }


  if (updateFields.length === 0) {
    return res.status(400).json({ error: 'No fields provided for update.' });
  }

  updateFields.push('updated_at = NOW()');
  updateValues.push(orderId);

  const updateQuery = `UPDATE orders SET ${updateFields.join(', ')} WHERE id = ?`;

  try {
    const [result] = await db.promise().query(updateQuery, updateValues);

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found for update.` });
    }
    console.log(`✅ Order ID ${orderId} updated successfully by admin ${req.session.adminUsername}.`);
    res.json({ message: 'Order updated successfully' });
  } catch (err) {
    console.error(`❌ Error updating order ID ${orderId}:`, err.message);
    return res.status(500).json({ error: 'Failed to update order. Check server logs.' });
  }
});

// ✅ Delete an order by ID (Admin route)
router.delete('/orders/:id', async (req, res) => { // Changed to async
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }

  try {
    const [result] = await db.promise().query('DELETE FROM orders WHERE id = ?', [orderId]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found for deletion.` });
    }
    console.log(`🗑️ Order ID ${orderId} deleted successfully by admin ${req.session.adminUsername}.`);
    res.json({ message: 'Order deleted successfully' });
  } catch (err) {
    console.error(`❌ Error deleting order ID ${orderId}:`, err.message);
    return res.status(500).json({ error: 'Failed to delete order.' });
  }
});

// 🧭 Dashboard Test Route (or can be used for dashboard stats)
router.get('/dashboard', (req, res) => {
  // Could fetch some aggregate data here, e.g., order counts
  res.json({
    message: `Welcome to the admin dashboard, ${req.session.adminUsername}!`,
    user: req.session.adminUsername,
    sessionID: req.sessionID,
    sessionExpires: req.session.cookie.expires
  });
});

module.exports = router;