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
router.use((req, res, next) => {
  if (req.path === '/login' || req.path === '/logout') {
    return next();
  }
  if (req.session && req.session.isAdmin) {
    return next();
  }
  console.warn('🚫 Admin Route: Unauthorized access attempt to', req.path, 'from IP:', req.ip);
  return res.status(403).json({ error: 'Unauthorized. Please login.' });
});

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    if (username !== (process.env.ADMIN_USERNAME || 'admin') ) {
      console.warn(`Login attempt failed for username: ${username} (username mismatch)`);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const match = await bcrypt.compare(password, (process.env.ADMIN_PASSWORD_HASH || '$2b$12$JZl9Acv6F9vu9HsbRYxrk.kAHqx87zeO3igEBRyMdcQqs4Lp5t.Ge'));
    if (!match) {
      console.warn(`Login attempt failed for username: ${username} (password mismatch)`);
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    req.session.isAdmin = true;
    req.session.adminUsername = username;
    req.session.save(err => {
        if(err) {
            console.error('Error saving session after login:', err);
            return res.status(500).json({ error: 'Internal server error during login session handling.' });
        }
        console.log('✅ Admin login successful, session ID:', req.sessionID, 'User:', username);
        res.json({ message: 'Login successful', isAdmin: true, username: username });
    });
  } catch (error) {
    console.error('❌ Login error:', error);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
});

router.post('/logout', (req, res) => {
  const adminUsername = req.session ? req.session.adminUsername : 'unknown';
  req.session.destroy(err => {
    if (err) {
      console.error('❌ Logout error:', err);
      return res.status(500).json({ error: 'Logout failed. Please try again.' });
    }
    res.clearCookie('sid'); 
    console.log(`✅ Admin logout successful for user: ${adminUsername}`);
    res.json({ message: 'Logged out successfully.' });
  });
});


router.get('/orders', async (req, res) => {
  console.log(`Attempting to fetch orders for admin: ${req.session.adminUsername}`);
  // Select order_status and alias it AS status for frontend compatibility
  const query = `
    SELECT 
      id, customer_name, phone, address, items,
      subtotal, shipping, total_price, weight, order_status AS status, -- Changed here
      payment_method, payment_status, razorpay_order_id, razorpay_payment_id,
      delivery_type, created_at, updated_at, notes
    FROM orders 
    ORDER BY created_at DESC
  `;

  try {
    const [results] = await db.promise().query(query);
    if (!results) {
      console.warn('⚠️ No orders found or query returned null/undefined from DB.');
      return res.status(200).json([]); 
    }
    console.log(`Retrieved ${results.length} raw orders from DB.`);

    const modifiedResults = results.map((order, index) => {
      // ... (item parsing logic remains the same as previous good version) ...
      let parsedItemsArray = [];
      if (order.items && typeof order.items === 'string') { /* ... item parsing ... */ }
      else if (Array.isArray(order.items)) { parsedItemsArray = order.items; }
      // ... (rest of item parsing and error handling for items)

      const formattedItems = parsedItemsArray.map((item, itemIndex) => { /* ... item formatting ... */ });
      
      return {
        id: order.id, customer_name: order.customer_name || 'N/A',
        phone: order.phone || 'N/A', address: order.address || 'N/A',
        items: formattedItems, subtotal: parseFloat(order.subtotal) || 0,
        shipping: parseFloat(order.shipping) || 0, total_price: parseFloat(order.total_price) || 0,
        weight: parseFloat(order.weight) || 0, 
        status: order.status || 'Unknown', // This now uses the aliased 'status' from DB's 'order_status'
        payment_method: order.payment_method || 'N/A', payment_status: order.payment_status || 'N/A',
        razorpay_order_id: order.razorpay_order_id || null, razorpay_payment_id: order.razorpay_payment_id || null,
        delivery_type: order.delivery_type || 'N/A', created_at: order.created_at,
        updated_at: order.updated_at, notes: order.notes || null
      };
    });
    console.log(`Successfully processed ${modifiedResults.length} orders for admin response.`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(modifiedResults);
  } catch (err) { /* ... error handling ... */ }
});

router.get('/orders/:id', async (req, res) => {
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) return res.status(400).json({ error: 'Invalid order ID format.' });
  
  try {
    // Fetch order_status and alias it as status
    const [results] = await db.promise().query('SELECT *, order_status AS status FROM orders WHERE id = ?', [orderId]);
    if (!results || results.length === 0) return res.status(404).json({ error: `Order with ID ${orderId} not found.` });

    let order = results[0];
    // ... (item parsing logic for single order remains same) ...
    let parsedItemsArray = []; /* ... */ order.items = parsedItemsArray.map(/* ... */);
    // 'order.status' will now correctly have the value from 'order_status' due to the alias
    res.json(order);
  } catch (err) { /* ... error handling ... */ }
});

router.put('/orders/:id', async (req, res) => {
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) return res.status(400).json({ error: 'Invalid order ID format.' });
  
  // 'status' from req.body will update the 'order_status' column
  const { items, total_price, address, status, weight, payment_status, customer_name, phone, notes } = req.body;
  
  // ... (validations for status and payment_status remain same) ...
  const validStatuses = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled', 'Payment Failed'];
  if (status && !validStatuses.includes(status)) { /* ... */ }
  const validPaymentStatuses = ['pending', 'completed', 'failed', 'refunded'];
  if (payment_status && !validPaymentStatuses.includes(payment_status)) { /* ... */ }


  let serializedItems;
  if (items !== undefined) { /* ... item serialization for update ... */ }

  const updateFields = [];
  const updateValues = [];

  if (serializedItems !== undefined) { updateFields.push('items = ?'); updateValues.push(serializedItems); }
  if (total_price !== undefined) { updateFields.push('total_price = ?'); updateValues.push(parseFloat(total_price) || 0); }
  if (address !== undefined) { updateFields.push('address = ?'); updateValues.push(address); }
  if (status !== undefined) { updateFields.push('order_status = ?'); updateValues.push(status); } // Changed to order_status
  if (weight !== undefined) { updateFields.push('weight = ?'); updateValues.push(parseFloat(weight) || 0); }
  if (payment_status !== undefined) { updateFields.push('payment_status = ?'); updateValues.push(payment_status); }
  if (customer_name !== undefined) { updateFields.push('customer_name = ?'); updateValues.push(customer_name); }
  if (phone !== undefined) { updateFields.push('phone = ?'); updateValues.push(phone); }
  if (notes !== undefined) { updateFields.push('notes = ?'); updateValues.push(notes); }

  if (updateFields.length === 0) return res.status(400).json({ error: 'No valid fields provided for update.' });

  updateFields.push('updated_at = NOW()');
  updateValues.push(orderId);

  const updateQuery = `UPDATE orders SET ${updateFields.join(', ')} WHERE id = ?`;
  try {
    const [result] = await db.promise().query(updateQuery, updateValues);
    if (result.affectedRows === 0) return res.status(404).json({ error: `Order with ID ${orderId} not found for update or no changes made.` });
    res.json({ message: 'Order updated successfully' });
  } catch (err) { /* ... error handling ... */ }
});

// ... (deleteOrder, dashboard routes remain same) ...
router.delete('/orders/:id', async (req, res) => { /* ... */ });
router.get('/dashboard', (req, res) => { /* ... */ });

module.exports = router;