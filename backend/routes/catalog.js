const express = require('express');
const { getSeedCategories, getSeedProducts, normalizeProduct, query } = require('../services/catalog');

const router = express.Router();

const getIndiaMysqlNow = () => {
  const indiaOffsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(Date.now() + indiaOffsetMs).toISOString().slice(0, 19).replace('T', ' ');
};

const activeCouponWhere = `
  enabled = 1
  AND (expires_at IS NULL OR expires_at >= ?)
  AND (usage_limit IS NULL OR usage_count < usage_limit)
`;

const calculateDiscount = (coupon, subtotal) => {
  const amount = Number(subtotal || 0);
  const value = Number(coupon.discount_value || 0);
  if (coupon.discount_type === 'flat') return Math.min(amount, value);
  return Math.min(amount, Math.round((amount * value) / 100));
};

router.get('/products', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    const where = ['available = 1'];
    const values = [];

    if (category && category !== 'all') {
      where.push('category = ?');
      values.push(category);
    }
    if (search) {
      where.push('(name LIKE ? OR description LIKE ? OR category LIKE ?)');
      values.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const rows = await query(
      `SELECT * FROM products
       WHERE ${where.join(' AND ')}
       ORDER BY category, id`,
      values
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, products: rows.map(normalizeProduct) });
  } catch (error) {
    const products = getSeedProducts();
    const category = String(req.query.category || '').trim();
    const filteredProducts = category && category !== 'all'
      ? products.filter((item) => item.category === category)
      : products;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, products: filteredProducts, fallback: true });
  }
});

router.get('/categories', async (req, res) => {
  try {
    const rows = await query('SELECT slug, name, name_te, image FROM categories ORDER BY sort_order, name');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, categories: rows });
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, categories: getSeedCategories(), fallback: true });
  }
});

router.get('/coupons', async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, code, description, discount_type, discount_value, expires_at
       FROM admin_coupons
       WHERE ${activeCouponWhere}
       ORDER BY created_at DESC`,
      [getIndiaMysqlNow()]
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, coupons: rows });
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, coupons: [], fallback: true });
  }
});

router.post('/coupons/validate', async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotal || 0);
    if (!code || subtotal <= 0) {
      return res.status(400).json({ success: false, error: 'Coupon code and subtotal are required.' });
    }

    const rows = await query(
      `SELECT * FROM admin_coupons WHERE UPPER(code) = ? AND ${activeCouponWhere} LIMIT 1`,
      [code, getIndiaMysqlNow()]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Coupon is invalid, expired, disabled, or fully used.' });
    }

    const coupon = rows[0];
    const discount = calculateDiscount(coupon, subtotal);
    res.json({
      success: true,
      coupon: {
        id: coupon.id,
        code: coupon.code,
        description: coupon.description,
        discount_type: coupon.discount_type,
        discount_value: Number(coupon.discount_value)
      },
      discount,
      total: Math.max(0, subtotal - discount)
    });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to validate coupon.' });
  }
});

module.exports = router;

