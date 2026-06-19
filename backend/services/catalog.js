const fs = require('fs');
const path = require('path');
const db = require('../db');

const query = async (sql, values = []) => {
  const [rows] = await db.promise().query(sql, values);
  return rows;
};

const catalogTablesSql = [
  `CREATE TABLE IF NOT EXISTS categories (
    id INT AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(80) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    name_te VARCHAR(200) NULL,
    description TEXT NULL,
    image VARCHAR(500) NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(180) NOT NULL,
    name_te VARCHAR(220) NULL,
    description TEXT NULL,
    description_te TEXT NULL,
    category VARCHAR(80) NOT NULL,
    image VARCHAR(500) NULL,
    price DECIMAL(10,2) NOT NULL DEFAULT 0,
    stock INT NULL,
    quantity_options JSON NULL,
    heritage TEXT NULL,
    heritage_te TEXT NULL,
    rating DECIMAL(3,2) NULL,
    featured TINYINT(1) NOT NULL DEFAULT 0,
    available TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_products_category (category),
    INDEX idx_products_available (available)
  )`
];

const categoryLabels = {
  pachchallu: { name: 'Pachchallu', name_te: 'Pachchallu', sort_order: 1 },
  podulu: { name: 'Podulu', name_te: 'Podulu', sort_order: 2 },
  snacks: { name: 'Snacks', name_te: 'Snacks', sort_order: 3 },
  sweets: { name: 'Sweets', name_te: 'Sweets', sort_order: 4 },
  meals: { name: 'Meals & Combos', name_te: 'Meals & Combos', sort_order: 5 }
};

const parseSeedProducts = () => {
  const menuPath = path.join(__dirname, '../frontend/menu.html');
  const html = fs.readFileSync(menuPath, 'utf8');
  const match = html.match(/(?:const|let)\s+menuData\s*=\s*\[/);
  if (!match) return [];

  const start = match.index + match[0].lastIndexOf('[');
  const afterCatalog = html.indexOf('let globalLangButtons', start);
  const end = afterCatalog === -1 ? -1 : html.lastIndexOf('];', afterCatalog);
  if (end === -1) return [];

  const arraySource = html.slice(start, end + 1);
  try {
    return Function(`"use strict"; return (${arraySource});`)();
  } catch (error) {
    console.error('Failed to parse menu catalog seed data:', error.message);
    return [];
  }
};


const getSeedProducts = () => parseSeedProducts();

const getSeedCategories = () => {
  const products = parseSeedProducts();
  const slugs = [...new Set(products.map((item) => item.category).filter(Boolean))];
  return slugs.map((slug) => {
    const label = categoryLabels[slug] || { name: slug, name_te: slug, sort_order: 99 };
    return { slug, name: label.name, name_te: label.name_te, image: null, sort_order: label.sort_order };
  }).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
};
const ensureCatalogTables = async () => {
  for (const sql of catalogTablesSql) {
    await query(sql);
  }

  const couponColumns = await query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'admin_coupons'`,
    [process.env.DB_NAME]
  );
  if (couponColumns.length && !couponColumns.some((row) => row.COLUMN_NAME === 'usage_count')) {
    await query('ALTER TABLE admin_coupons ADD COLUMN usage_count INT NOT NULL DEFAULT 0 AFTER usage_limit');
  }

  const [{ count }] = await query('SELECT COUNT(*) AS count FROM products');
  if (Number(count) > 0) return;

  const products = parseSeedProducts();
  const categories = [...new Set(products.map((item) => item.category).filter(Boolean))];

  for (const slug of categories) {
    const label = categoryLabels[slug] || { name: slug, name_te: slug, sort_order: 99 };
    await query(
      `INSERT INTO categories (slug, name, name_te, sort_order)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), name_te = VALUES(name_te), sort_order = VALUES(sort_order)`,
      [slug, label.name, label.name_te, label.sort_order]
    );
  }

  for (const item of products) {
    const quantityOptions = item.quantityOptions || null;
    const price = item.price || (quantityOptions && quantityOptions[0] && quantityOptions[0].price) || 0;
    await query(
      `INSERT INTO products (
        id, name, name_te, description, description_te, category, image, price, stock,
        quantity_options, heritage, heritage_te, rating, available
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        name_te = VALUES(name_te),
        description = VALUES(description),
        description_te = VALUES(description_te),
        category = VALUES(category),
        image = VALUES(image),
        price = VALUES(price),
        quantity_options = VALUES(quantity_options),
        heritage = VALUES(heritage),
        heritage_te = VALUES(heritage_te),
        rating = VALUES(rating),
        available = 1`,
      [
        item.id,
        item.name && item.name.en,
        item.name && item.name.te,
        item.description && item.description.en,
        item.description && item.description.te,
        item.category,
        item.image,
        price,
        item.stock || null,
        quantityOptions ? JSON.stringify(quantityOptions) : null,
        item.heritage && item.heritage.en,
        item.heritage && item.heritage.te,
        item.rating || null
      ]
    );
  }

  console.log(`Seeded ${products.length} products from the existing live menu catalog.`);
};

const normalizeProduct = (row) => {
  let quantityOptions = [];
  if (Array.isArray(row.quantity_options)) {
    quantityOptions = row.quantity_options;
  } else {
    try {
      quantityOptions = row.quantity_options ? JSON.parse(row.quantity_options) : [];
    } catch (error) {
      quantityOptions = [];
    }
  }

  return {
    id: row.id,
    name: { en: row.name || '', te: row.name_te || row.name || '' },
    description: { en: row.description || '', te: row.description_te || row.description || '' },
    category: row.category,
    heritage: { en: row.heritage || '', te: row.heritage_te || row.heritage || '' },
    rating: Number(row.rating || 0),
    image: row.image,
    price: Number(row.price || 0),
    stock: row.stock,
    available: Number(row.available) === 1,
    quantityOptions
  };
};

module.exports = {
  ensureCatalogTables,
  getSeedCategories,
  getSeedProducts,
  normalizeProduct,
  query
};
