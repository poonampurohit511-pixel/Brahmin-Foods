const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { notifyOrderStatus } = require('../services/email');

const router = express.Router();

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '$2b$12$JZl9Acv6F9vu9HsbRYxrk.kAHqx87zeO3igEBRyMdcQqs4Lp5t.Ge';
const JWT_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'change_this_admin_jwt_secret_in_env';
const JWT_EXPIRES_IN = process.env.ADMIN_JWT_EXPIRES_IN || '12h';
const DB_NAME = process.env.DB_NAME;
const uploadDir = path.join(__dirname, '../frontend/pictures/admin-uploads');

const resourceConfig = {
  products: {
    candidates: ['products', 'menu_items', 'items', 'product'],
    search: ['name', 'title', 'description', 'category'],
    image: ['image', 'image_url', 'images', 'photo'],
    label: ['name', 'title', 'product_name'],
    category: ['category_id', 'category', 'category_name'],
    price: ['price', 'offer_price', 'sale_price'],
    stock: ['stock', 'quantity'],
    boolean: ['featured', 'is_featured', 'available', 'is_available', 'status']
  },
  categories: {
    candidates: ['categories', 'product_categories', 'category'],
    search: ['name', 'title', 'description'],
    image: ['image', 'image_url', 'photo'],
    label: ['name', 'title', 'category_name']
  },
  coupons: {
    candidates: ['coupons', 'coupon_codes', 'admin_coupons'],
    search: ['code', 'name', 'description'],
    label: ['code', 'name']
  }
};

const adminTableSql = [
  `CREATE TABLE IF NOT EXISTS admin_coupons (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(80) NOT NULL UNIQUE,
    description TEXT NULL,
    discount_type ENUM('percentage','flat') NOT NULL DEFAULT 'percentage',
    discount_value DECIMAL(10,2) NOT NULL DEFAULT 0,
    usage_limit INT NULL,
    usage_count INT NOT NULL DEFAULT 0,
    expires_at DATETIME NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`
];

const query = async (sql, values = []) => {
  const [rows] = await db.promise().query(sql, values);
  return rows;
};

const quoteId = (value) => `\`${String(value).replace(/`/g, '``')}\``;

const pickColumn = (columns, candidates) => candidates.find((name) => columns.some((column) => column.name === name));

const normalizeJson = (value, fallback) => {
  if (!value) return fallback;
  if (Array.isArray(value) || typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
};

let schemaCache = null;

const loadSchema = async () => {
  if (schemaCache) return schemaCache;
  const rows = await query(
    `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_KEY, EXTRA, IS_NULLABLE
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ?
     ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    [DB_NAME]
  );

  const tables = {};
  rows.forEach((row) => {
    if (!tables[row.TABLE_NAME]) tables[row.TABLE_NAME] = [];
    tables[row.TABLE_NAME].push({
      name: row.COLUMN_NAME,
      type: row.DATA_TYPE,
      key: row.COLUMN_KEY,
      extra: row.EXTRA,
      nullable: row.IS_NULLABLE === 'YES'
    });
  });

  schemaCache = tables;
  return tables;
};

const clearSchemaCache = () => {
  schemaCache = null;
};

const ensureAdminTables = async () => {
  for (const sql of adminTableSql) {
    await query(sql);
  }
  clearSchemaCache();
};

ensureAdminTables().catch((error) => {
  console.error('Admin support table setup failed:', error.message);
});

const resolveResource = async (resource) => {
  const config = resourceConfig[resource];
  if (!config) return null;
  const schema = await loadSchema();
  const table = config.candidates.find((candidate) => schema[candidate]);
  if (!table) return { config, table: null, columns: [], idColumn: null };
  const columns = schema[table];
  const idColumn =
    columns.find((column) => column.key === 'PRI') ||
    columns.find((column) => column.name === 'id') ||
    columns[0];
  return { config, table, columns, idColumn: idColumn && idColumn.name };
};

const requireAdmin = (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    return next();
  } catch (error) {
    return res.status(401).json({ error: 'Session expired. Please login again.' });
  }
};

const createToken = () => jwt.sign({ username: ADMIN_USERNAME, role: 'admin' }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  const usernameOk = username === ADMIN_USERNAME;
  const passwordOk = await bcrypt.compare(password, ADMIN_PASSWORD_HASH);
  if (!usernameOk || !passwordOk) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  res.json({
    token: createToken(),
    user: { username: ADMIN_USERNAME, role: 'admin' }
  });
});

router.post('/logout', requireAdmin, (req, res) => {
  res.json({ message: 'Logged out successfully.' });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({ user: { username: req.admin.username, role: req.admin.role } });
});

router.use(requireAdmin);

router.get('/schema', async (req, res) => {
  try {
    const schema = await loadSchema();
    const resources = {};
    for (const name of Object.keys(resourceConfig)) {
      const resolved = await resolveResource(name);
      resources[name] = {
        table: resolved.table,
        idColumn: resolved.idColumn,
        columns: resolved.columns.map((column) => column.name)
      };
    }
    res.json({ tables: Object.keys(schema), resources });
  } catch (error) {
    res.status(500).json({ error: 'Failed to inspect database schema.' });
  }
});

const formatOrder = (order) => {
  const parsedItems = normalizeJson(order.items, []);
  return {
    ...order,
    id: order.id,
    customer_name: order.customer_name || 'N/A',
    phone: order.phone || 'N/A',
    address: order.address || 'N/A',
    items: Array.isArray(parsedItems) ? parsedItems : [],
    subtotal: Number(order.subtotal || 0),
    shipping: Number(order.shipping || 0),
    total_price: Number(order.total_price || 0),
    weight: Number(order.weight || 0),
    status: order.status || order.order_status || 'Pending'
  };
};

router.get('/orders', async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, customer_name, phone, address, city, state, pincode, items,
              subtotal, shipping, total_price, weight, order_status AS status,
              payment_method, payment_status, razorpay_order_id, razorpay_payment_id,
              delivery_type, created_at, updated_at
       FROM orders
       ORDER BY created_at DESC
       LIMIT 500`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json(rows.map(formatOrder));
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve orders.' });
  }
});

router.get('/orders/:id', async (req, res) => {
  try {
    const rows = await query('SELECT *, order_status AS status FROM orders WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    res.json(formatOrder(rows[0]));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch order details.' });
  }
});

router.put('/orders/:id', async (req, res) => {
  const allowed = {
    items: 'items',
    total_price: 'total_price',
    address: 'address',
    status: 'order_status',
    weight: 'weight',
    payment_status: 'payment_status',
    customer_name: 'customer_name',
    phone: 'phone'
  };
  const validStatuses = ['Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled', 'Processing', 'Payment Failed'];
  const fields = [];
  const values = [];

  Object.entries(allowed).forEach(([bodyKey, column]) => {
    if (req.body[bodyKey] === undefined) return;
    if (bodyKey === 'status' && !validStatuses.includes(req.body[bodyKey])) return;
    fields.push(`${quoteId(column)} = ?`);
    values.push(bodyKey === 'items' ? JSON.stringify(req.body[bodyKey]) : req.body[bodyKey]);
  });

  if (!fields.length) return res.status(400).json({ error: 'No valid fields provided for update.' });

  try {
    values.push(req.params.id);
    const result = await query(`UPDATE orders SET ${fields.join(', ')}, updated_at = NOW() WHERE id = ?`, values);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Order not found.' });
    if (req.body.status) {
      const rows = await query('SELECT id, customer_name, phone, order_status AS status FROM orders WHERE id = ?', [req.params.id]);
      if (rows.length) notifyOrderStatus(rows[0]).catch((error) => console.error('Order status notification failed:', error.message));
    }
    res.json({ message: 'Order updated successfully.' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update order.' });
  }
});

router.delete('/orders/:id', async (req, res) => {
  try {
    const result = await query('DELETE FROM orders WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Order not found.' });
    res.json({ message: 'Order deleted successfully.' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete order.' });
  }
});

router.get('/dashboard/stats', async (req, res) => {
  try {
    const [orderStats] = await query('SELECT COUNT(*) AS total_orders FROM orders');
    const recentOrders = (await query(
      `SELECT id, customer_name, phone, total_price, order_status AS status, items, delivery_type, payment_status, payment_method, created_at
       FROM orders ORDER BY created_at DESC LIMIT 8`
    )).map(formatOrder);

    const productResource = await resolveResource('products');
    const couponResource = await resolveResource('coupons');
    const productCount = productResource.table ? (await query(`SELECT COUNT(*) AS count FROM ${quoteId(productResource.table)}`))[0].count : 0;
    const couponCount = couponResource.table ? (await query(`SELECT COUNT(*) AS count FROM ${quoteId(couponResource.table)}`))[0].count : 0;

    res.json({
      cards: {
        total_products: Number(productCount || 0),
        total_orders: Number(orderStats.total_orders || 0),
        total_coupons: Number(couponCount || 0)
      },
      recentOrders
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load dashboard stats.' });
  }
});

const listResource = async (resource, req, res) => {
  const resolved = await resolveResource(resource);
  if (!resolved.table) return res.json({ data: [], meta: { unavailable: true, message: `No ${resource} table found in the database.` } });

  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 100);
  const offset = (page - 1) * limit;
  const search = String(req.query.search || '').trim();
  const filterColumn = req.query.filterColumn;
  const filterValue = req.query.filterValue;
  const where = [];
  const values = [];
  const searchable = resolved.config.search.filter((name) => resolved.columns.some((column) => column.name === name));

  if (search && searchable.length) {
    where.push(`(${searchable.map((column) => `${quoteId(column)} LIKE ?`).join(' OR ')})`);
    searchable.forEach(() => values.push(`%${search}%`));
  }

  if (filterColumn && filterValue && resolved.columns.some((column) => column.name === filterColumn)) {
    where.push(`${quoteId(filterColumn)} = ?`);
    values.push(filterValue);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderColumn = resolved.columns.some((column) => column.name === 'created_at') ? 'created_at' : resolved.idColumn;
  const rows = await query(
    `SELECT * FROM ${quoteId(resolved.table)} ${whereSql} ORDER BY ${quoteId(orderColumn)} DESC LIMIT ? OFFSET ?`,
    [...values, limit, offset]
  );
  const count = await query(`SELECT COUNT(*) AS total FROM ${quoteId(resolved.table)} ${whereSql}`, values);
  res.json({
    data: rows,
    meta: {
      table: resolved.table,
      idColumn: resolved.idColumn,
      columns: resolved.columns,
      page,
      limit,
      total: count[0].total
    }
  });
};

const createResource = async (resource, req, res) => {
  const resolved = await resolveResource(resource);
  if (!resolved.table) return res.status(404).json({ error: `No ${resource} table found in the database.` });
  const writable = resolved.columns.filter((column) => column.name !== resolved.idColumn && !String(column.extra).includes('auto_increment'));
  const fields = writable.filter((column) => req.body[column.name] !== undefined);
  if (!fields.length) return res.status(400).json({ error: 'No valid fields provided.' });

  const values = fields.map((column) => {
    const value = req.body[column.name];
    return Array.isArray(value) || (value && typeof value === 'object') ? JSON.stringify(value) : value;
  });
  const sql = `INSERT INTO ${quoteId(resolved.table)} (${fields.map((column) => quoteId(column.name)).join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`;
  const result = await query(sql, values);
  res.status(201).json({ message: `${resource.slice(0, -1)} created successfully.`, id: result.insertId });
};

const getResource = async (resource, req, res) => {
  const resolved = await resolveResource(resource);
  if (!resolved.table) return res.status(404).json({ error: `No ${resource} table found in the database.` });
  const rows = await query(
    `SELECT * FROM ${quoteId(resolved.table)} WHERE ${quoteId(resolved.idColumn)} = ? LIMIT 1`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: `${resource.slice(0, -1)} not found.` });
  res.json({ data: rows[0], meta: { table: resolved.table, idColumn: resolved.idColumn, columns: resolved.columns } });
};

const updateResource = async (resource, req, res) => {
  const resolved = await resolveResource(resource);
  if (!resolved.table) return res.status(404).json({ error: `No ${resource} table found in the database.` });
  const writable = resolved.columns.filter((column) => column.name !== resolved.idColumn && !String(column.extra).includes('auto_increment'));
  const fields = writable.filter((column) => req.body[column.name] !== undefined);
  if (!fields.length) return res.status(400).json({ error: 'No valid fields provided.' });

  const values = fields.map((column) => {
    const value = req.body[column.name];
    return Array.isArray(value) || (value && typeof value === 'object') ? JSON.stringify(value) : value;
  });
  values.push(req.params.id);
  const sql = `UPDATE ${quoteId(resolved.table)} SET ${fields.map((column) => `${quoteId(column.name)} = ?`).join(', ')} WHERE ${quoteId(resolved.idColumn)} = ?`;
  const result = await query(sql, values);
  if (result.affectedRows === 0) return res.status(404).json({ error: `${resource.slice(0, -1)} not found.` });
  res.json({ message: `${resource.slice(0, -1)} updated successfully.` });
};

const deleteResource = async (resource, req, res) => {
  const resolved = await resolveResource(resource);
  if (!resolved.table) return res.status(404).json({ error: `No ${resource} table found in the database.` });
  const result = await query(`DELETE FROM ${quoteId(resolved.table)} WHERE ${quoteId(resolved.idColumn)} = ?`, [req.params.id]);
  if (result.affectedRows === 0) return res.status(404).json({ error: `${resource.slice(0, -1)} not found.` });
  res.json({ message: `${resource.slice(0, -1)} deleted successfully.` });
};

['products', 'categories', 'coupons'].forEach((resource) => {
  router.get(`/${resource}`, (req, res) => listResource(resource, req, res).catch(() => res.status(500).json({ error: `Failed to load ${resource}.` })));
  router.get(`/${resource}/:id`, (req, res) => getResource(resource, req, res).catch(() => res.status(500).json({ error: `Failed to load ${resource.slice(0, -1)}.` })));
  router.post(`/${resource}`, (req, res) => createResource(resource, req, res).catch((error) => res.status(500).json({ error: error.message || `Failed to create ${resource}.` })));
  router.put(`/${resource}/:id`, (req, res) => updateResource(resource, req, res).catch((error) => res.status(500).json({ error: error.message || `Failed to update ${resource}.` })));
  router.delete(`/${resource}/:id`, (req, res) => deleteResource(resource, req, res).catch(() => res.status(500).json({ error: `Failed to delete ${resource}.` })));
});

router.post('/uploads', async (req, res) => {
  try {
    const { fileName, dataUrl } = req.body || {};
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/.exec(dataUrl || '');
    if (!match) return res.status(400).json({ error: 'A PNG, JPG, or WEBP data URL is required.' });

    fs.mkdirSync(uploadDir, { recursive: true });
    const extension = match[1].split('/')[1].replace('jpeg', 'jpg');
    const safeName = String(fileName || `admin-${Date.now()}`).replace(/[^a-z0-9_-]/gi, '-').slice(0, 80);
    const finalName = `${Date.now()}-${safeName}.${extension}`;
    const finalPath = path.join(uploadDir, finalName);
    fs.writeFileSync(finalPath, Buffer.from(match[2], 'base64'));
    res.status(201).json({ url: `/pictures/admin-uploads/${finalName}` });
  } catch (error) {
    res.status(500).json({ error: 'Image upload failed.' });
  }
});

module.exports = router;
