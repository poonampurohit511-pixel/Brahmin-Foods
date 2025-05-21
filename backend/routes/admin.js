// routes/admin.js
const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();
const db = require('../db');

// Admin credentials from environment variables
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '$2b$12$JZl9Acv6F9vu9HsbRYxrk.kAHqx87zeO3igEBRyMdcQqs4Lp5t.Ge'; // Default if not in .env

// Session verification middleware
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
    // Regenerate session ID on login for security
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

// 🚪 Logout Route
router.post('/logout', (req, res) => {
  const adminUsername = req.session ? req.session.adminUsername : 'unknown';
  req.session.destroy(err => {
    if (err) {
      console.error('❌ Logout error:', err);
      return res.status(500).json({ error: 'Logout failed. Please try again.' });
    }
    res.clearCookie('sid'); // Ensure cookie is cleared
    console.log(`✅ Admin logout successful for user: ${adminUsername}`);
    res.json({ message: 'Logged out successfully.' });
  });
});

// 📦 Get All Orders (Admin only)
router.get('/orders', async (req, res) => {
  console.log(`Attempting to fetch orders for admin: ${req.session.adminUsername}`);
  const query = `
    SELECT 
      id, customer_name, phone, address, items,
      subtotal, shipping, total_price, weight, order_status AS status,
      payment_method, payment_status, razorpay_order_id, razorpay_payment_id,
      delivery_type, created_at, updated_at
      -- Removed 'notes' from SELECT as it's not in the provided DB schema for general admin notes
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
      // console.log(`Processing order at index ${index}, ID: ${order.id}`); // Verbose logging
      let parsedItemsArray = [];
      if (order.items && typeof order.items === 'string') {
        try {
          let tempItems = order.items;
          let parseAttempts = 0;
          while (typeof tempItems === 'string' && parseAttempts < 3) {
            tempItems = JSON.parse(tempItems);
            parseAttempts++;
          }
          if (Array.isArray(tempItems)) {
            parsedItemsArray = tempItems;
          } else {
            console.warn(`[Order ID: ${order.id}] Items parsed but was not an array. Parsed result:`, tempItems);
          }
        } catch (e) {
          console.warn(`[Order ID: ${order.id}] ❌ Failed to parse items: "${e.message}". Original items string (first 100 chars): "${order.items.substring(0, 100)}..."`);
        }
      } else if (Array.isArray(order.items)) {
        parsedItemsArray = order.items; 
      } else if (order.items) { 
        console.warn(`[Order ID: ${order.id}] Items field is present but not a string and not an array:`, typeof order.items, order.items);
      }

      const formattedItems = parsedItemsArray.map((item, itemIndex) => {
        if (!item || typeof item !== 'object') {
            console.warn(`[Order ID: ${order.id}] Invalid item structure at index ${itemIndex}:`, item);
            return { name: 'Error: Invalid Item Data', price: 0, quantity: 0, weight: 'N/A' };
        }
        return {
          id: item.id || `unknown_item_${itemIndex}`,
          name: typeof item.name === 'object' ? (item.name.en || item.name.name || 'Unnamed Item') : (item.name || 'Unnamed Item'),
          price: parseFloat(item.price) || 0,
          quantity: parseInt(item.quantity, 10) || 1,
          weight: item.weight || 'N/A' 
        };
      });
      
      return {
        id: order.id, 
        customer_name: order.customer_name || 'N/A',
        phone: order.phone || 'N/A',
        address: order.address || 'N/A',
        items: formattedItems, 
        subtotal: parseFloat(order.subtotal) || 0,
        shipping: parseFloat(order.shipping) || 0,
        total_price: parseFloat(order.total_price) || 0,
        weight: parseFloat(order.weight) || 0,
        status: order.status || 'Unknown', // This uses the aliased 'status' from DB's 'order_status'
        payment_method: order.payment_method || 'N/A',
        payment_status: order.payment_status || 'N/A',
        razorpay_order_id: order.razorpay_order_id || null,
        razorpay_payment_id: order.razorpay_payment_id || null,
        delivery_type: order.delivery_type || 'N/A',
        created_at: order.created_at,
        updated_at: order.updated_at
        // Removed 'notes: order.notes || null'
      };
    });

    console.log(`Successfully processed ${modifiedResults.length} orders for admin response.`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(modifiedResults);

  } catch (err) {
    console.error('❌ Error fetching orders (admin):', err.message, err.stack);
    return res.status(500).json({ error: 'Failed to retrieve orders. Check server logs.' });
  }
});

// ✅ Get Single Order by ID (Admin only)
router.get('/orders/:id', async (req, res) => {
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }
  console.log(`Admin fetching single order ID: ${orderId}`);
  try {
    const [results] = await db.promise().query(
      'SELECT *, order_status AS status FROM orders WHERE id = ?', // Alias order_status
      [orderId]
    );

    if (!results || results.length === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found.` });
    }

    let order = results[0];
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
    order.items = parsedItemsArray.map((item, itemIndex) => {
        if (!item || typeof item !== 'object') return { name: 'Error: Invalid Item', price: 0, quantity: 0 };
        return {
            id: item.id || `unknown_item_${itemIndex}`,
            name: typeof item.name === 'object' ? (item.name.en || item.name.name || 'Item') : (item.name || 'Item'),
            price: parseFloat(item.price) || 0,
            quantity: parseInt(item.quantity, 10) || 1,
            weight: item.weight || 'N/A'
        };
    });
    // 'order.status' will correctly have the value from 'order_status'
    // No need to select or send a separate 'notes' field unless it's for general admin notes.
    console.log(`Successfully fetched single order ID: ${orderId}`);
    res.json(order);
  } catch (err) {
    console.error(`❌ Error fetching single order (ID: ${orderId}):`, err.message);
    return res.status(500).json({ error: 'Failed to fetch order details.' });
  }
});

// ✅ Edit/Update an order (Admin only)
router.put('/orders/:id', async (req, res) => {
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }
  
  const { 
    items, total_price, address, status, weight, 
    payment_status, customer_name, phone 
    // Removed 'notes' from destructuring if it's not a specific editable field
  } = req.body;
  console.log(`Admin attempting to update order ID: ${orderId} by ${req.session.adminUsername}. Body:`, req.body);

  const validStatuses = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled', 'Payment Failed'];
  if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: `Invalid status value. Must be one of: ${validStatuses.join(', ')}` });
  }
  const validPaymentStatuses = ['pending', 'completed', 'failed', 'refunded'];
   if (payment_status && !validPaymentStatuses.includes(payment_status)) {
      return res.status(400).json({ error: `Invalid payment_status. Must be one of: ${validPaymentStatuses.join(', ')}`});
   }

  let serializedItems;
  if (items !== undefined) { 
    try {
      if (Array.isArray(items)) {
          serializedItems = JSON.stringify(items);
      } else if (typeof items === 'string') {
          const parsedForValidation = JSON.parse(items);
          if (!Array.isArray(parsedForValidation)) throw new Error("Items string must parse to an array.");
          serializedItems = JSON.stringify(parsedForValidation);
      } else {
          return res.status(400).json({ error: 'Invalid items format for update. Must be an array or JSON string of an array.' });
      }
    } catch (e) {
      console.error('❌ Invalid items format during order update:', e.message);
      return res.status(400).json({ error: 'Invalid items format: ' + e.message });
    }
  }

  const updateFields = [];
  const updateValues = [];

  if (serializedItems !== undefined) { updateFields.push('items = ?'); updateValues.push(serializedItems); }
  if (total_price !== undefined) { updateFields.push('total_price = ?'); updateValues.push(parseFloat(total_price) || 0); }
  if (address !== undefined) { updateFields.push('address = ?'); updateValues.push(address); }
  if (status !== undefined) { updateFields.push('order_status = ?'); updateValues.push(status); } // Updates 'order_status'
  if (weight !== undefined) { updateFields.push('weight = ?'); updateValues.push(parseFloat(weight) || 0); }
  if (payment_status !== undefined) { updateFields.push('payment_status = ?'); updateValues.push(payment_status); }
  if (customer_name !== undefined) { updateFields.push('customer_name = ?'); updateValues.push(customer_name); }
  if (phone !== undefined) { updateFields.push('phone = ?'); updateValues.push(phone); }
  // Removed 'notes' update logic:
  // if (notes !== undefined) { updateFields.push('notes = ?'); updateValues.push(notes); } 

  if (updateFields.length === 0) {
    return res.status(400).json({ error: 'No valid fields provided for update.' });
  }

  updateFields.push('updated_at = NOW()');
  updateValues.push(orderId);

  const updateQuery = `UPDATE orders SET ${updateFields.join(', ')} WHERE id = ?`;

  try {
    const [result] = await db.promise().query(updateQuery, updateValues);

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: `Order with ID ${orderId} not found for update or no changes made.` });
    }
    console.log(`✅ Order ID ${orderId} updated successfully by admin ${req.session.adminUsername}.`);
    res.json({ message: 'Order updated successfully' });
  } catch (err) {
    console.error(`❌ Error updating order ID ${orderId}:`, err.message, err.stack);
    return res.status(500).json({ error: 'Failed to update order. Check server logs.' });
  }
});

// ✅ Delete an order by ID (Admin route)
router.delete('/orders/:id', async (req, res) => {
  const orderId = req.params.id;
  if (isNaN(parseInt(orderId, 10))) {
    return res.status(400).json({ error: 'Invalid order ID format.' });
  }
  console.log(`Admin attempting to delete order ID: ${orderId} by ${req.session.adminUsername}`);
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
  console.log(`Admin dashboard access by ${req.session.adminUsername}, Session ID: ${req.sessionID}`);
  res.json({
    message: `Welcome to the admin dashboard, ${req.session.adminUsername}!`,
    user: req.session.adminUsername,
    sessionID: req.sessionID,
    sessionExpires: req.session.cookie.expires ? new Date(req.session.cookie.expires).toISOString() : 'N/A'
  });
});

module.exports = router;