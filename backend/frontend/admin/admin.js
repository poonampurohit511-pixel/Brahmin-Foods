const API_BASE = window.location.origin;
const tokenKey = 'brahmin_admin_token';

const state = {
  active: 'dashboard',
  token: localStorage.getItem(tokenKey),
  schema: null,
  products: [],
  categories: [],
  orders: [],
  coupons: []
};

const navItems = [
  ['dashboard', 'Dashboard', 'layout-dashboard'],
  ['products', 'Products', 'package'],
  ['orders', 'Orders', 'shopping-bag'],
  ['coupons', 'Coupons', 'ticket-percent'],
  ['logout', 'Logout', 'log-out']
];

const titles = {
  dashboard: ['Dashboard', 'Simple store overview'],
  products: ['Products', 'Live catalog used by the customer website'],
  orders: ['Orders', 'View details, search, and update order status'],
  coupons: ['Coupons', 'Create, edit, delete, enable, and disable offers']
};

const statusOptions = ['Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled', 'Processing', 'Payment Failed'];
const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const icon = (name, cls = 'h-4 w-4') => `<i data-lucide="${name}" class="${cls}"></i>`;

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const formatMoney = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
}).format(Number(value || 0));

const formatDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const parseMaybeJson = (value, fallback = []) => {
  if (Array.isArray(value) || (value && typeof value === 'object')) return value;
  try {
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    return fallback;
  }
};

const normalizeImage = (src) => {
  if (!src) return '';
  if (/^https?:\/\//i.test(src) || src.startsWith('/')) return src;
  return `/${src.replace(/^\/?/, '')}`;
};

const statusClass = (status = '') => `status-${String(status).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
const statusBadge = (status = 'Pending') => `<span class="status-badge ${statusClass(status)}">${escapeHtml(status || 'Pending')}</span>`;

const setContent = (html) => {
  qs('#content').innerHTML = html;
  if (window.lucide) window.lucide.createIcons();
};

const notifyClientUpdate = (channelName, type, storageKey) => {
  try {
    const payload = String(Date.now());
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(channelName);
      channel.postMessage({ type, payload });
      channel.close();
    }
    localStorage.setItem(storageKey, payload);
  } catch (error) {}
};

const notifyCatalogChanged = () => notifyClientUpdate(
  'brahmin_catalog_updates',
  'catalog-changed',
  'brahmin_catalog_updated_at'
);

const notifyCouponsChanged = () => notifyClientUpdate(
  'brahmin_coupon_updates',
  'coupons-changed',
  'brahmin_coupons_updated_at'
);

// ⚡ PERFORMANCE: Auto-refresh on changes (< 0.8s response time)
let autoRefreshTimer = null;
const debounceRefresh = (callback, delay = 250) => {
  clearTimeout(autoRefreshTimer);
  autoRefreshTimer = setTimeout(callback, delay);
};

const onCatalogChanged = () => {
  debounceRefresh(() => {
    if (state.active === 'products') renderProducts();
    if (state.active === 'dashboard') renderDashboard();
    toast('✓ Catalog updated', 'info');
  }, 300);
};

const onCouponsChanged = () => {
  debounceRefresh(() => {
    if (state.active === 'coupons') renderCoupons();
    toast('✓ Coupons updated', 'info');
  }, 300);
};

// Monitor for changes with BroadcastChannel
if ('BroadcastChannel' in window) {
  try {
    const catalogChannel = new BroadcastChannel('brahmin_catalog_updates');
    catalogChannel.addEventListener('message', (event) => {
      if (event.data?.type === 'catalog-changed') onCatalogChanged();
    });

    const couponChannel = new BroadcastChannel('brahmin_coupon_updates');
    couponChannel.addEventListener('message', (event) => {
      if (event.data?.type === 'coupons-changed') onCouponsChanged();
    });
  } catch (error) {}
}

const toast = (message, type = 'success') => {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  if (type === 'error') el.style.background = 'rgba(180, 35, 24, 0.96)';
  qs('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3800);
};

const confirmDialog = (message, title = 'Confirm action') => new Promise((resolve) => {
  const modal = qs('#confirm-modal');
  qs('#confirm-title').textContent = title;
  qs('#confirm-message').textContent = message;
  modal.classList.remove('hidden');
  modal.classList.add('flex');

  const cleanup = (answer) => {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    qs('#confirm-ok').onclick = null;
    qs('#confirm-cancel').onclick = null;
    resolve(answer);
  };

  qs('#confirm-ok').onclick = () => cleanup(true);
  qs('#confirm-cancel').onclick = () => cleanup(false);
});

const api = async (path, options = {}) => {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers, cache: 'no-store' });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (error) {
    data = { error: text || 'Request failed' };
  }
  if (!res.ok) {
    if (res.status === 401) logout(true);
    throw new Error(data.error || 'Request failed');
  }
  return data;
};

const skeleton = (count = 4) => `
  <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
    ${Array.from({ length: count }).map(() => '<div class="skeleton"></div>').join('')}
  </div>
`;

const authRedirect = () => {
  const path = window.location.pathname;
  if (!state.token && path !== '/admin/login') history.replaceState({}, '', '/admin/login');
  if (state.token && (path === '/admin' || path === '/admin/login')) history.replaceState({}, '', '/admin/dashboard');
};

const activeFromUrl = () => {
  if (window.location.pathname.includes('/login')) return 'login';
  const tab = new URLSearchParams(window.location.search).get('tab') || 'dashboard';
  return titles[tab] ? tab : 'dashboard';
};

const showLogin = () => {
  qs('#login-view').classList.remove('hidden');
  qs('#login-view').classList.add('flex');
  qs('#admin-view').classList.add('hidden');
  if (window.lucide) window.lucide.createIcons();
};

const showAdmin = () => {
  qs('#login-view').classList.add('hidden');
  qs('#login-view').classList.remove('flex');
  qs('#admin-view').classList.remove('hidden');
};

const renderShell = () => {
  showAdmin();
  const [title, subtitle] = titles[state.active] || titles.dashboard;
  qs('#page-title').textContent = title;
  qs('#page-subtitle').textContent = subtitle;
  qs('#nav').innerHTML = navItems.map(([id, label, iconName]) => `
    <button class="nav-item ${state.active === id ? 'active' : ''}" data-route="${id}">
      ${icon(iconName)}
      <span>${label}</span>
    </button>
  `).join('');
  qsa('[data-route]').forEach((button) => button.addEventListener('click', () => {
    closeSidebar();
    setRoute(button.dataset.route);
  }));
  if (window.lucide) window.lucide.createIcons();
};

const openSidebar = () => {
  qs('#sidebar').classList.remove('-translate-x-full');
  qs('#sidebar-backdrop').classList.remove('hidden');
};

const closeSidebar = () => {
  qs('#sidebar').classList.add('-translate-x-full');
  qs('#sidebar-backdrop').classList.add('hidden');
};

const logout = async (silent = false) => {
  try {
    if (state.token && !silent) await api('/api/admin/logout', { method: 'POST' });
  } catch (error) {}
  state.token = null;
  localStorage.removeItem(tokenKey);
  history.replaceState({}, '', '/admin/login');
  showLogin();
};

const setRoute = (route, replace = false) => {
  if (route === 'logout') return logout();
  state.active = titles[route] ? route : 'dashboard';
  const target = state.active === 'dashboard' ? '/admin/dashboard' : `/admin/dashboard?tab=${state.active}`;
  history[replace ? 'replaceState' : 'pushState']({}, '', target);
  renderShell();
  renderActive();
};

const loadSchema = async () => {
  if (!state.schema) state.schema = await api('/api/admin/schema');
  return state.schema;
};

const loadCategories = async () => {
  const data = await api('/api/categories');
  state.categories = data.categories || [];
  return state.categories;
};

const metricCard = (label, value, iconName) => `
  <article class="metric-card">
    <div class="metric-icon">${icon(iconName)}</div>
    <div class="metric-value">${value}</div>
    <div class="metric-label">${label}</div>
  </article>
`;

const renderDashboard = async () => {
  setContent(skeleton(4));
  const data = await api('/api/admin/dashboard/stats');
  const cards = data.cards || {};
  const recentOrders = data.recentOrders || [];
  setContent(`
    <section class="space-y-5">
      <div class="metric-grid">
        ${metricCard('Total Products', cards.total_products || 0, 'package')}
        ${metricCard('Total Orders', cards.total_orders || 0, 'shopping-bag')}
        ${metricCard('Total Coupons', cards.total_coupons || 0, 'ticket-percent')}
        ${metricCard('Recent Orders', recentOrders.length, 'clock')}
      </div>
      <div class="glass-card rounded-2xl p-5">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-black">Recent Orders</h2>
            <p class="text-sm text-stone-500">Newest customer orders from the live database</p>
          </div>
          <button class="btn-secondary" data-route="orders">${icon('arrow-right')} Open Orders</button>
        </div>
        ${ordersTable(recentOrders, false)}
      </div>
    </section>
  `);
  qsa('[data-route]').forEach((button) => button.addEventListener('click', () => setRoute(button.dataset.route)));
};

const productCategoryName = (slug) => {
  const found = state.categories.find((category) => category.slug === slug);
  return found ? found.name : slug || '-';
};

const quantityOptionsLabel = (product) => {
  const options = parseMaybeJson(product.quantity_options, []);
  if (!options.length) return '-';
  return options.map((option) => `${option.weight} - ${formatMoney(option.price)}`).join(', ');
};

const productCards = (products) => products.map((product) => `
  <article class="resource-card">
    <div class="resource-card-media">
      ${product.image ? `<img src="${escapeHtml(normalizeImage(product.image))}" alt="${escapeHtml(product.name)}">` : icon('image', 'h-8 w-8')}
    </div>
    <div class="resource-card-body">
      <div class="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 class="font-black">${escapeHtml(product.name || '-')}</h3>
          <p class="text-sm text-stone-500">${escapeHtml(productCategoryName(product.category))}</p>
        </div>
        ${statusBadge(Number(product.available) === 1 ? 'Enabled' : 'Disabled')}
      </div>
      <p class="text-xl font-black">${formatMoney(product.price)}</p>
      <p class="mt-2 min-h-10 text-sm text-stone-600">${escapeHtml(quantityOptionsLabel(product))}</p>
      <div class="mt-4 flex gap-2">
        <button class="btn-secondary flex-1 edit-product" data-id="${product.id}">${icon('pencil')} Edit</button>
        <button class="icon-button delete-product" data-id="${product.id}" aria-label="Delete product">${icon('trash-2')}</button>
      </div>
    </div>
  </article>
`).join('') || '<div class="glass-card rounded-2xl p-6 text-sm text-stone-500">No products found.</div>';

const renderProducts = async () => {
  setContent(skeleton(6));
  const [schema] = await Promise.all([loadSchema(), loadCategories()]);
  const productMeta = schema.resources.products;
  const data = await api('/api/admin/products?limit=100');
  state.products = data.data || [];

  setContent(`
    <section class="space-y-5">
      <div class="glass-card rounded-2xl p-4">
        <div class="toolbar">
          <input id="product-search" class="field" placeholder="Search products">
          <select id="category-filter" class="select-field">
            <option value="">All Categories</option>
            ${state.categories.map((category) => `<option value="${escapeHtml(category.slug)}">${escapeHtml(category.name)}</option>`).join('')}
          </select>
          <span class="badge justify-center">${state.products.length} products</span>
          <button id="add-product" class="btn-primary">${icon('plus')} Add Product</button>
        </div>
      </div>
      <div id="products-grid" class="resource-grid">${productCards(state.products)}</div>
    </section>
  `);

  const applyFilters = () => {
    const search = qs('#product-search').value.toLowerCase();
    const category = qs('#category-filter').value;
    const filtered = state.products.filter((product) => {
      const haystack = [product.name, product.name_te, product.category, product.description].join(' ').toLowerCase();
      return (!search || haystack.includes(search)) && (!category || product.category === category);
    });
    qs('#products-grid').innerHTML = productCards(filtered);
    bindProductActions(productMeta);
  };

  qs('#product-search').addEventListener('input', applyFilters);
  qs('#category-filter').addEventListener('change', applyFilters);
  qs('#add-product').addEventListener('click', () => openProductForm(productMeta));
  bindProductActions(productMeta);
};

const bindProductActions = (meta) => {
  qsa('.edit-product').forEach((button) => button.addEventListener('click', () => openProductForm(meta, button.dataset.id)));
  qsa('.delete-product').forEach((button) => button.addEventListener('click', async () => {
    if (!await confirmDialog('Delete this product from the live catalog?', 'Delete product')) return;
    await api(`/api/admin/products/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' });
    toast('Product deleted.');
    renderProducts();
  }));
  if (window.lucide) window.lucide.createIcons();
};

const getRow = async (resource, id) => {
  const data = await api(`/api/admin/${resource}/${encodeURIComponent(id)}`);
  return data.data || {};
};

const quantityOptionRow = (option = {}) => `
  <div class="quantity-option-row grid gap-2 md:grid-cols-[1fr_1fr_auto]">
    <input class="field quantity-weight" value="${escapeHtml(option.weight || '')}" placeholder="250g">
    <input class="field quantity-price" type="number" step="0.01" value="${escapeHtml(option.price ?? '')}" placeholder="150">
    <button class="icon-button remove-quantity-row" type="button" aria-label="Remove quantity option">${icon('trash-2')}</button>
  </div>
`;

const readQuantityOptions = (root) => qsa('.quantity-option-row', root)
  .map((row) => ({
    weight: qs('.quantity-weight', row).value.trim(),
    price: Number(qs('.quantity-price', row).value)
  }))
  .filter((option) => option.weight && Number.isFinite(option.price) && option.price >= 0);

const fileToDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const openProductForm = async (meta, id) => {
  const current = id ? await getRow('products', id) : { available: 1, quantity_options: [] };
  const options = parseMaybeJson(current.quantity_options, []);
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4';
  modal.innerHTML = `
    <form class="glass-card max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl p-5" id="product-form">
      <div class="mb-5 flex items-center justify-between gap-4">
        <div>
          <p class="text-sm font-bold text-stone-500">Live product catalog</p>
          <h2 class="text-2xl font-black">${id ? 'Edit' : 'Add'} Product</h2>
        </div>
        <button type="button" class="icon-button close-form">${icon('x')}</button>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <label class="block"><span class="field-label">Product Name</span><input class="field" name="name" value="${escapeHtml(current.name || '')}" required></label>
        <label class="block"><span class="field-label">Category</span><select class="select-field" name="category" required>
          ${state.categories.map((category) => `<option value="${escapeHtml(category.slug)}" ${current.category === category.slug ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
        </select></label>
        <label class="block md:col-span-2"><span class="field-label">Price</span><input class="field" name="price" type="number" min="0" step="0.01" value="${escapeHtml(current.price ?? '')}" required></label>
        <label class="block md:col-span-2">
          <span class="field-label">Product Image</span>
          <div class="product-image-preview mb-2" id="image-preview">${current.image ? `<img src="${escapeHtml(normalizeImage(current.image))}" alt="${escapeHtml(current.name || 'Product image')}">` : ''}</div>
          <input class="field" name="image" value="${escapeHtml(current.image || '')}" placeholder="pictures/example.jpg">
          <input id="product-image-file" class="mt-2 block w-full text-sm text-stone-600" type="file" accept="image/png,image/jpeg,image/webp">
        </label>
        <label class="surface-card flex items-center justify-between gap-3 p-3">
          <span class="field-label mb-0">Available on Website</span>
          <input type="checkbox" name="available" ${Number(current.available ?? 1) ? 'checked' : ''}>
        </label>
        <div class="md:col-span-2">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span class="field-label mb-0">Quantity Options</span>
            <button class="btn-secondary" id="add-quantity-row" type="button">${icon('plus')} Add option</button>
          </div>
          <div id="quantity-options" class="space-y-2">${(options.length ? options : [{}]).map(quantityOptionRow).join('')}</div>
        </div>
      </div>
      <div class="mt-5 flex flex-wrap justify-end gap-3">
        <button type="button" class="btn-secondary close-form">Cancel</button>
        <button class="btn-primary" type="submit">${icon('save')} Save Product</button>
      </div>
    </form>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  qsa('.close-form', modal).forEach((button) => button.addEventListener('click', () => modal.remove()));
  qs('#add-quantity-row', modal).addEventListener('click', () => {
    qs('#quantity-options', modal).insertAdjacentHTML('beforeend', quantityOptionRow());
    if (window.lucide) window.lucide.createIcons();
  });
  modal.addEventListener('click', (event) => {
    const removeButton = event.target.closest('.remove-quantity-row');
    if (!removeButton) return;
    const rows = qs('#quantity-options', modal);
    removeButton.closest('.quantity-option-row').remove();
    if (!rows.children.length) rows.insertAdjacentHTML('beforeend', quantityOptionRow());
  });
  qs('#product-image-file', modal).addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    const uploaded = await api('/api/admin/uploads', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, dataUrl })
    });
    qs('[name="image"]', modal).value = uploaded.url;
    qs('#image-preview', modal).innerHTML = `<img src="${escapeHtml(uploaded.url)}" alt="${escapeHtml(file.name)}">`;
    toast('Image uploaded.');
  });
  qs('#product-form', modal).addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      name: qs('[name="name"]', modal).value.trim(),
      category: qs('[name="category"]', modal).value,
      price: Number(qs('[name="price"]', modal).value || 0),
      image: qs('[name="image"]', modal).value.trim(),
      available: qs('[name="available"]', modal).checked ? 1 : 0,
      quantity_options: JSON.stringify(readQuantityOptions(modal))
    };
    await api(id ? `/api/admin/products/${encodeURIComponent(id)}` : '/api/admin/products', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    toast('Product saved.');
    modal.remove();
    renderProducts();
  });
};

const orderItemsSummary = (order, limit = 3) => (order.items || []).slice(0, limit).map((item) => {
  const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
  return `<div>${escapeHtml(item.quantity || 1)} x ${escapeHtml(name || 'Item')} ${item.weight ? `<span class="text-stone-400">(${escapeHtml(item.weight)})</span>` : ''}</div>`;
}).join('') || 'No items';

const statusSelect = (id, current) => `
  <select class="select-field order-status min-w-36" data-id="${id}">
    ${statusOptions.map((status) => `<option ${status === current ? 'selected' : ''}>${status}</option>`).join('')}
  </select>
`;

const ordersTable = (orders, editable = true) => `
  <div class="table-wrap">
    <table class="data-table">
      <thead>
        <tr>
          ${editable ? '<th style="width: 40px;"><input type="checkbox" id="select-all-orders" style="cursor: pointer;"></th>' : ''}
          <th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Payment</th><th>Date</th>${editable ? '<th>Actions</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${orders.map((order) => `
          <tr>
            ${editable ? `<td style="width: 40px; text-align: center;"><input type="checkbox" class="order-checkbox" data-id="${order.id}" style="cursor: pointer;"></td>` : ''}
            <td><p class="font-black">#${order.id}</p><p class="text-xs text-stone-500">${escapeHtml(order.delivery_type || 'Delivery')}</p></td>
            <td><p class="font-bold">${escapeHtml(order.customer_name || 'N/A')}</p><p class="text-xs text-stone-500">${escapeHtml(order.phone || '')}</p></td>
            <td>${orderItemsSummary(order)}</td>
            <td class="font-black">${formatMoney(order.total_price)}</td>
            <td>${editable ? statusSelect(order.id, order.status) : statusBadge(order.status)}</td>
            <td>${statusBadge(order.payment_status || order.payment_method || '-')}</td>
            <td>${formatDate(order.created_at)}</td>
            ${editable ? `<td><button class="icon-button view-order" data-id="${order.id}" aria-label="View order">${icon('eye')}</button></td>` : ''}
          </tr>
        `).join('') || `<tr><td colspan="${editable ? 9 : 8}" class="text-center text-stone-500">No orders found.</td></tr>`}
      </tbody>
    </table>
  </div>
`;

const renderOrders = async () => {
  setContent(skeleton(4));
  state.orders = await api('/api/admin/orders');
  setContent(`
    <section class="space-y-5">
      <div class="glass-card rounded-2xl p-4">
        <div class="grid gap-3 md:grid-cols-[1fr_180px]">
          <input id="order-search" class="field" placeholder="Search orders by ID, customer, phone, status, or item">
          <span class="badge justify-center">${state.orders.length} orders</span>
        </div>
      </div>
      <div id="batch-actions" class="glass-card rounded-2xl p-4 hidden flex gap-2 items-center">
        <span id="selected-count" class="text-sm font-bold">0 selected</span>
        <button id="download-selected-btn" class="btn-secondary" title="Download selected orders as PDFs">${icon('download')} Download PDFs</button>
        <button id="delete-selected-btn" class="btn-danger" title="Delete selected orders">${icon('trash-2')} Delete Selected</button>
        <button id="clear-selection-btn" class="btn-soft">Clear</button>
      </div>
      <div id="orders-table">${ordersTable(state.orders)}</div>
    </section>
  `);
  qs('#order-search').addEventListener('input', () => {
    const search = qs('#order-search').value.toLowerCase();
    const filtered = state.orders.filter((order) => JSON.stringify(order).toLowerCase().includes(search));
    qs('#orders-table').innerHTML = ordersTable(filtered);
    bindOrderActions();
  });
  bindOrderActions();
  setupBatchActions();
};

const downloadOrderPDF = async (order, modal) => {
  try {
    const element = document.createElement('div');
    element.innerHTML = `
      <div style="padding: 20px; font-family: Arial, sans-serif;">
        <h1 style="text-align: center; color: #155724; margin-bottom: 20px;">Order Invoice #${order.id}</h1>
        <div style="margin-bottom: 20px; padding: 10px; border: 1px solid #ddd;">
          <h3 style="margin: 0 0 10px 0;">Customer Information</h3>
          <p style="margin: 5px 0;"><strong>Name:</strong> ${escapeHtml(order.customer_name)}</p>
          <p style="margin: 5px 0;"><strong>Phone:</strong> ${escapeHtml(order.phone)}</p>
          <p style="margin: 5px 0;"><strong>Address:</strong> ${escapeHtml([order.address, order.city, order.state, order.pincode].filter(Boolean).join(', '))}</p>
        </div>
        <div style="margin-bottom: 20px; padding: 10px; border: 1px solid #ddd;">
          <h3 style="margin: 0 0 10px 0;">Order Details</h3>
          <p style="margin: 5px 0;"><strong>Order ID:</strong> #${order.id}</p>
          <p style="margin: 5px 0;"><strong>Status:</strong> ${escapeHtml(order.status)}</p>
          <p style="margin: 5px 0;"><strong>Payment Status:</strong> ${escapeHtml(order.payment_status || order.payment_method || '-')}</p>
          <p style="margin: 5px 0;"><strong>Delivery Type:</strong> ${escapeHtml(order.delivery_type || 'Delivery')}</p>
          <p style="margin: 5px 0;"><strong>Date:</strong> ${formatDate(order.created_at)}</p>
        </div>
        <div style="margin-bottom: 20px;">
          <h3 style="margin: 0 0 10px 0;">Items Ordered</h3>
          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr style="background-color: #f0f0f0;">
                <th style="border: 1px solid #ddd; padding: 8px; text-align: left;">Item</th>
                <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Qty</th>
                <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Price</th>
                <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${(order.items || []).map((item) => {
                const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
                const total = Number(item.price || 0) * Number(item.quantity || 1);
                return `<tr>
                  <td style="border: 1px solid #ddd; padding: 8px;">${escapeHtml(name || 'Item')} ${item.weight ? `<span style="color: #666;">(${escapeHtml(item.weight)})</span>` : ''}</td>
                  <td style="border: 1px solid #ddd; padding: 8px; text-align: right;">${item.quantity || 1}</td>
                  <td style="border: 1px solid #ddd; padding: 8px; text-align: right;">${formatMoney(item.price || 0)}</td>
                  <td style="border: 1px solid #ddd; padding: 8px; text-align: right;"><strong>${formatMoney(total)}</strong></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        <div style="padding: 10px; border: 1px solid #ddd; text-align: right;">
          <p style="margin: 5px 0;"><strong>Subtotal:</strong> ${formatMoney(order.subtotal)}</p>
          <p style="margin: 5px 0;"><strong>Shipping:</strong> ${formatMoney(order.shipping)}</p>
          <h2 style="margin: 10px 0 0 0; color: #155724;">Total: ${formatMoney(order.total_price)}</h2>
        </div>
      </div>
    `;
    
    const opt = {
      margin: 10,
      filename: `order-${order.id}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2 },
      jsPDF: { orientation: 'portrait', unit: 'mm', format: 'a4' }
    };
    
    html2pdf().set(opt).from(element).save();
    toast('✓ PDF downloaded');
  } catch (error) {
    toast('Failed to generate PDF: ' + error.message, 'error');
  }
};

const deleteOrder = async (id, modal) => {
  if (!await confirmDialog('Delete this order permanently? This action cannot be undone.', 'Delete Order')) return;
  try {
    await api(`/api/admin/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('✓ Order deleted');
    modal.remove();
    renderOrders();
  } catch (error) {
    toast('Failed to delete order: ' + error.message, 'error');
  }
};

const getSelectedOrderIds = () => {
  return Array.from(qsa('.order-checkbox:checked')).map((cb) => cb.dataset.id);
};

const updateBatchActionsDisplay = () => {
  const selected = getSelectedOrderIds();
  const batchDiv = qs('#batch-actions');
  if (selected.length === 0) {
    batchDiv.classList.add('hidden');
    batchDiv.classList.remove('flex');
  } else {
    batchDiv.classList.remove('hidden');
    batchDiv.classList.add('flex');
    qs('#selected-count').textContent = `${selected.length} selected`;
  }
};

const downloadSelectedOrders = async () => {
  const ids = getSelectedOrderIds();
  if (!ids.length) {
    toast('No orders selected', 'error');
    return;
  }

  try {
    const zip = new JSZip();
    let count = 0;

    for (const id of ids) {
      const order = await api(`/api/admin/orders/${encodeURIComponent(id)}`);
      const element = document.createElement('div');
      element.innerHTML = `
        <div style="padding: 20px; font-family: Arial, sans-serif;">
          <h1 style="text-align: center; color: #155724; margin-bottom: 20px;">Order Invoice #${order.id}</h1>
          <div style="margin-bottom: 20px; padding: 10px; border: 1px solid #ddd;">
            <h3 style="margin: 0 0 10px 0;">Customer Information</h3>
            <p style="margin: 5px 0;"><strong>Name:</strong> ${escapeHtml(order.customer_name)}</p>
            <p style="margin: 5px 0;"><strong>Phone:</strong> ${escapeHtml(order.phone)}</p>
            <p style="margin: 5px 0;"><strong>Address:</strong> ${escapeHtml([order.address, order.city, order.state, order.pincode].filter(Boolean).join(', '))}</p>
          </div>
          <div style="margin-bottom: 20px; padding: 10px; border: 1px solid #ddd;">
            <h3 style="margin: 0 0 10px 0;">Order Details</h3>
            <p style="margin: 5px 0;"><strong>Order ID:</strong> #${order.id}</p>
            <p style="margin: 5px 0;"><strong>Status:</strong> ${escapeHtml(order.status)}</p>
            <p style="margin: 5px 0;"><strong>Payment Status:</strong> ${escapeHtml(order.payment_status || order.payment_method || '-')}</p>
            <p style="margin: 5px 0;"><strong>Delivery Type:</strong> ${escapeHtml(order.delivery_type || 'Delivery')}</p>
            <p style="margin: 5px 0;"><strong>Date:</strong> ${formatDate(order.created_at)}</p>
          </div>
          <div style="margin-bottom: 20px;">
            <h3 style="margin: 0 0 10px 0;">Items Ordered</h3>
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="background-color: #f0f0f0;">
                  <th style="border: 1px solid #ddd; padding: 8px; text-align: left;">Item</th>
                  <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Qty</th>
                  <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Price</th>
                  <th style="border: 1px solid #ddd; padding: 8px; text-align: right;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${(order.items || []).map((item) => {
                  const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
                  const total = Number(item.price || 0) * Number(item.quantity || 1);
                  return `<tr>
                    <td style="border: 1px solid #ddd; padding: 8px;">${escapeHtml(name || 'Item')} ${item.weight ? `<span style="color: #666;">(${escapeHtml(item.weight)})</span>` : ''}</td>
                    <td style="border: 1px solid #ddd; padding: 8px; text-align: right;">${item.quantity || 1}</td>
                    <td style="border: 1px solid #ddd; padding: 8px; text-align: right;">${formatMoney(item.price || 0)}</td>
                    <td style="border: 1px solid #ddd; padding: 8px; text-align: right;"><strong>${formatMoney(total)}</strong></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div style="padding: 10px; border: 1px solid #ddd; text-align: right;">
            <p style="margin: 5px 0;"><strong>Subtotal:</strong> ${formatMoney(order.subtotal)}</p>
            <p style="margin: 5px 0;"><strong>Shipping:</strong> ${formatMoney(order.shipping)}</p>
            <h2 style="margin: 10px 0 0 0; color: #155724;">Total: ${formatMoney(order.total_price)}</h2>
          </div>
        </div>
      `;

      try {
        const pdf = await html2pdf().set({
          margin: 10,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: { scale: 2 },
          jsPDF: { orientation: 'portrait', unit: 'mm', format: 'a4' }
        }).from(element).outputPdf('arraybuffer');
        
        zip.file(`order-${order.id}.pdf`, pdf);
        count++;
      } catch (e) {
        console.error(`Failed to generate PDF for order ${order.id}`, e);
      }
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    saveAs(zipBlob, `orders-${Date.now()}.zip`);
    toast(`✓ Downloaded ${count} order PDFs`);
  } catch (error) {
    toast('Failed to download orders: ' + error.message, 'error');
  }
};

const deleteSelectedOrders = async () => {
  const ids = getSelectedOrderIds();
  if (!ids.length) {
    toast('No orders selected', 'error');
    return;
  }

  if (!await confirmDialog(`Delete ${ids.length} order(s)? This action cannot be undone.`, 'Delete Orders')) return;

  try {
    let deleted = 0;
    for (const id of ids) {
      try {
        await api(`/api/admin/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
        deleted++;
      } catch (e) {
        console.error(`Failed to delete order ${id}`, e);
      }
    }
    toast(`✓ Deleted ${deleted} order(s)`);
    renderOrders();
  } catch (error) {
    toast('Failed to delete orders: ' + error.message, 'error');
  }
};

const setupBatchActions = () => {
  const selectAllCheckbox = qs('#select-all-orders');
  if (!selectAllCheckbox) return;

  selectAllCheckbox.addEventListener('change', (e) => {
    qsa('.order-checkbox').forEach((cb) => cb.checked = e.target.checked);
    updateBatchActionsDisplay();
  });

  qsa('.order-checkbox').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const allChecked = qsa('.order-checkbox').length === qsa('.order-checkbox:checked').length;
      selectAllCheckbox.checked = allChecked;
      updateBatchActionsDisplay();
    });
  });

  const downloadBtn = qs('#download-selected-btn');
  const deleteBtn = qs('#delete-selected-btn');
  const clearBtn = qs('#clear-selection-btn');

  if (downloadBtn) downloadBtn.addEventListener('click', downloadSelectedOrders);
  if (deleteBtn) deleteBtn.addEventListener('click', deleteSelectedOrders);
  if (clearBtn) clearBtn.addEventListener('click', () => {
    qsa('.order-checkbox').forEach((cb) => cb.checked = false);
    qs('#select-all-orders').checked = false;
    updateBatchActionsDisplay();
  });
};

const bindOrderActions = () => {
  qsa('.order-status').forEach((select) => select.addEventListener('change', async () => {
    await api(`/api/admin/orders/${encodeURIComponent(select.dataset.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ status: select.value })
    });
    toast('Order status updated.');
  }));
  qsa('.view-order').forEach((button) => button.addEventListener('click', () => openOrderDetails(button.dataset.id)));
  if (window.lucide) window.lucide.createIcons();
};

const openOrderDetails = async (id) => {
  const order = await api(`/api/admin/orders/${encodeURIComponent(id)}`);
  const modal = document.createElement('div');
  modal.className = 'detail-drawer';
  modal.innerHTML = `
    <aside class="detail-panel p-5">
      <div class="mb-5 flex items-center justify-between gap-3">
        <div>
          <p class="text-sm text-stone-500">Order Details</p>
          <h2 class="text-2xl font-black">#${order.id}</h2>
        </div>
        <div class="flex items-center gap-2">
          <button class="icon-button download-order-pdf" data-id="${order.id}" aria-label="Download as PDF" title="Download PDF">${icon('download')}</button>
          <button class="icon-button delete-order" data-id="${order.id}" aria-label="Delete order" title="Delete Order">${icon('trash-2')}</button>
          <button class="icon-button close-details">${icon('x')}</button>
        </div>
      </div>
      <div class="space-y-4">
        <div class="surface-card p-4">
          <h3 class="font-black">${escapeHtml(order.customer_name)}</h3>
          <p class="text-sm text-stone-600">${escapeHtml(order.phone)}</p>
          <p class="mt-2 text-sm text-stone-600">${escapeHtml([order.address, order.city, order.state, order.pincode].filter(Boolean).join(', '))}</p>
        </div>
        <div class="surface-card p-4">
          <div class="mb-3 flex items-center justify-between"><span class="font-black">Status</span>${statusBadge(order.status)}</div>
          <p class="text-sm text-stone-600">Payment: ${escapeHtml(order.payment_status || order.payment_method || '-')}</p>
          <p class="text-sm text-stone-600">Date: ${formatDate(order.created_at)}</p>
        </div>
        <div class="surface-card p-4">
          <h3 class="mb-3 font-black">Items</h3>
          ${(order.items || []).map((item) => {
            const name = typeof item.name === 'object' ? item.name.en || item.name.name : item.name;
            return `<div class="mb-2 flex justify-between gap-3 text-sm"><span>${escapeHtml(item.quantity || 1)} x ${escapeHtml(name || 'Item')} ${item.weight ? `(${escapeHtml(item.weight)})` : ''}</span><strong>${formatMoney(Number(item.price || 0) * Number(item.quantity || 1))}</strong></div>`;
          }).join('') || '<p class="text-sm text-stone-500">No items.</p>'}
        </div>
        <div class="surface-card p-4">
          <div class="flex justify-between"><span>Subtotal</span><strong>${formatMoney(order.subtotal)}</strong></div>
          <div class="flex justify-between"><span>Shipping</span><strong>${formatMoney(order.shipping)}</strong></div>
          <div class="mt-2 flex justify-between border-t pt-2 text-lg"><span>Total</span><strong>${formatMoney(order.total_price)}</strong></div>
        </div>
      </div>
    </aside>
  `;
  document.body.appendChild(modal);
  qs('.close-details', modal).addEventListener('click', () => modal.remove());
  qs('.download-order-pdf', modal).addEventListener('click', () => downloadOrderPDF(order, modal));
  qs('.delete-order', modal).addEventListener('click', () => deleteOrder(order.id, modal));
  if (window.lucide) window.lucide.createIcons();
};

const isCouponExpired = (coupon) => {
  if (!coupon.expires_at) return false;
  const expiresAt = new Date(coupon.expires_at).getTime();
  return Number.isFinite(expiresAt) && expiresAt < Date.now();
};

const couponStatus = (coupon) => {
  if (isCouponExpired(coupon)) return 'Expired';
  return Number(coupon.enabled) === 1 ? 'Enabled' : 'Disabled';
};

const couponRows = (coupons) => `
  <div class="table-wrap">
    <table class="data-table">
      <thead><tr><th>Code</th><th>Discount</th><th>Usage</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${coupons.map((coupon) => `
          <tr>
            <td><p class="font-black">${escapeHtml(coupon.code)}</p><p class="text-xs text-stone-500">${escapeHtml(coupon.description || '')}</p></td>
            <td>${coupon.discount_type === 'flat' ? formatMoney(coupon.discount_value) : `${Number(coupon.discount_value)}%`}</td>
            <td>${Number(coupon.usage_count || 0)}${coupon.usage_limit ? ` / ${coupon.usage_limit}` : ''}</td>
            <td>${coupon.expires_at ? formatDate(coupon.expires_at) : 'No expiry'}</td>
            <td>${statusBadge(couponStatus(coupon))}</td>
            <td>
              <div class="flex gap-2">
                <button class="icon-button edit-coupon" data-id="${coupon.id}" aria-label="Edit coupon">${icon('pencil')}</button>
                <button class="icon-button toggle-coupon" data-id="${coupon.id}" data-enabled="${Number(coupon.enabled) === 1 ? '0' : '1'}" aria-label="Toggle coupon">${icon(Number(coupon.enabled) === 1 ? 'pause' : 'play')}</button>
                <button class="icon-button delete-coupon" data-id="${coupon.id}" aria-label="Delete coupon">${icon('trash-2')}</button>
              </div>
            </td>
          </tr>
        `).join('') || '<tr><td colspan="6" class="text-center text-stone-500">No coupons found.</td></tr>'}
      </tbody>
    </table>
  </div>
`;

const renderCoupons = async () => {
  setContent(skeleton(4));
  const data = await api('/api/admin/coupons?limit=100');
  state.coupons = data.data || [];
  const activeCouponCount = state.coupons.filter((coupon) => couponStatus(coupon) === 'Enabled').length;
  setContent(`
    <section class="space-y-5">
      <div class="glass-card rounded-2xl p-4">
        <div class="grid gap-3 md:grid-cols-[1fr_180px_auto]">
          <input id="coupon-search" class="field" placeholder="Search coupons">
          <span class="badge justify-center">${activeCouponCount} active coupons</span>
          <button id="add-coupon" class="btn-primary">${icon('plus')} Add Coupon</button>
        </div>
      </div>
      <div id="coupons-table">${couponRows(state.coupons)}</div>
    </section>
  `);
  qs('#coupon-search').addEventListener('input', () => {
    const search = qs('#coupon-search').value.toLowerCase();
    qs('#coupons-table').innerHTML = couponRows(state.coupons.filter((coupon) => JSON.stringify(coupon).toLowerCase().includes(search)));
    bindCouponActions();
  });
  qs('#add-coupon').addEventListener('click', () => openCouponForm());
  bindCouponActions();
};

const toDatetimeLocal = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const openCouponForm = async (id) => {
  const current = id ? await getRow('coupons', id) : { discount_type: 'percentage', enabled: 1 };
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4';
  modal.innerHTML = `
    <form class="glass-card max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5" id="coupon-form">
      <div class="mb-5 flex items-center justify-between gap-4">
        <h2 class="text-2xl font-black">${id ? 'Edit' : 'Add'} Coupon</h2>
        <button type="button" class="icon-button close-form">${icon('x')}</button>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <label class="block"><span class="field-label">Code</span><input class="field" name="code" value="${escapeHtml(current.code || '')}" required></label>
        <label class="block"><span class="field-label">Discount Type</span><select class="select-field" name="discount_type"><option value="percentage" ${current.discount_type !== 'flat' ? 'selected' : ''}>Percentage</option><option value="flat" ${current.discount_type === 'flat' ? 'selected' : ''}>Flat Amount</option></select></label>
        <label class="block md:col-span-2"><span class="field-label">Description</span><textarea class="textarea-field" name="description">${escapeHtml(current.description || '')}</textarea></label>
        <label class="block"><span class="field-label">Discount Value</span><input class="field" name="discount_value" type="number" min="0" step="0.01" value="${escapeHtml(current.discount_value ?? '')}" required></label>
        <label class="block"><span class="field-label">Usage Limit</span><input class="field" name="usage_limit" type="number" min="0" step="1" value="${escapeHtml(current.usage_limit ?? '')}"></label>
        <label class="block"><span class="field-label">Expires At</span><input class="field" name="expires_at" type="datetime-local" value="${escapeHtml(toDatetimeLocal(current.expires_at))}"></label>
        <label class="surface-card flex items-center justify-between gap-3 p-3"><span class="field-label mb-0">Enabled</span><input type="checkbox" name="enabled" ${Number(current.enabled ?? 1) ? 'checked' : ''}></label>
      </div>
      <div class="mt-5 flex flex-wrap justify-end gap-3">
        <button type="button" class="btn-secondary close-form">Cancel</button>
        <button class="btn-primary" type="submit">${icon('save')} Save Coupon</button>
      </div>
    </form>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();
  qsa('.close-form', modal).forEach((button) => button.addEventListener('click', () => modal.remove()));
  qs('[name="code"]', modal).addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/\s+/g, '');
  });
  qs('#coupon-form', modal).addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      code: qs('[name="code"]', modal).value.trim().toUpperCase(),
      description: qs('[name="description"]', modal).value.trim(),
      discount_type: qs('[name="discount_type"]', modal).value,
      discount_value: Number(qs('[name="discount_value"]', modal).value || 0),
      usage_limit: qs('[name="usage_limit"]', modal).value === '' ? null : Number(qs('[name="usage_limit"]', modal).value),
      expires_at: qs('[name="expires_at"]', modal).value || null,
      enabled: qs('[name="enabled"]', modal).checked ? 1 : 0
    };
    await api(id ? `/api/admin/coupons/${encodeURIComponent(id)}` : '/api/admin/coupons', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    notifyCouponsChanged();
    toast('Coupon saved.');
    modal.remove();
    renderCoupons();
  });
};

const bindCouponActions = () => {
  qsa('.edit-coupon').forEach((button) => button.addEventListener('click', () => openCouponForm(button.dataset.id)));
  qsa('.toggle-coupon').forEach((button) => button.addEventListener('click', async () => {
    await api(`/api/admin/coupons/${encodeURIComponent(button.dataset.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: Number(button.dataset.enabled) })
    });
    notifyCouponsChanged();
    toast('Coupon status updated.');
    renderCoupons();
  }));
  qsa('.delete-coupon').forEach((button) => button.addEventListener('click', async () => {
    if (!await confirmDialog('Delete this coupon?', 'Delete coupon')) return;
    await api(`/api/admin/coupons/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' });
    notifyCouponsChanged();
    toast('Coupon deleted.');
    renderCoupons();
  }));
  if (window.lucide) window.lucide.createIcons();
};

const renderActive = async () => {
  try {
    if (state.active === 'dashboard') return renderDashboard();
    if (state.active === 'products') return renderProducts();
    if (state.active === 'orders') return renderOrders();
    if (state.active === 'coupons') return renderCoupons();
    return renderDashboard();
  } catch (error) {
    toast(error.message, 'error');
    setContent(`<div class="glass-card rounded-2xl p-6 text-sm text-red-700">${escapeHtml(error.message)}</div>`);
  }
};

qs('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = qs('#login-submit');
  button.disabled = true;
  button.style.opacity = '.7';
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({
        username: qs('#login-username').value.trim(),
        password: qs('#login-password').value
      })
    });
    state.token = data.token;
    localStorage.setItem(tokenKey, data.token);
    toast('Login successful.');
    setRoute('dashboard', true);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
    button.style.opacity = '1';
  }
});

const togglePasswordVisibility = () => {
  const passwordInput = qs('#login-password');
  const toggleBtn = qs('#toggle-password');
  if (!passwordInput || !toggleBtn) return;
  
  if (passwordInput.type === 'password') {
    passwordInput.type = 'text';
    toggleBtn.innerHTML = '<i data-lucide="eye-off" class="h-4 w-4"></i>';
  } else {
    passwordInput.type = 'password';
    toggleBtn.innerHTML = '<i data-lucide="eye" class="h-4 w-4"></i>';
  }
  
  if (window.lucide) window.lucide.createIcons();
};

const toggleBtn = qs('#toggle-password');
if (toggleBtn) {
  toggleBtn.addEventListener('click', (e) => {
    e.preventDefault();
    togglePasswordVisibility();
  });
}

qs('#sidebar-toggle').addEventListener('click', openSidebar);
qs('#sidebar-backdrop').addEventListener('click', closeSidebar);
qs('#logout-button').addEventListener('click', () => logout());
qs('#refresh-button').addEventListener('click', () => renderActive());
window.addEventListener('popstate', () => {
  state.active = activeFromUrl();
  if (state.active !== 'login') {
    renderShell();
    renderActive();
  }
});

const init = async () => {
  authRedirect();
  const route = activeFromUrl();
  if (!state.token || route === 'login') return showLogin();
  try {
    await api('/api/admin/me');
    state.active = route;
    renderShell();
    renderActive();
  } catch (error) {
    logout(true);
  }
};

init();
