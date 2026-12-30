/* ==========================================================================
   Mahaveer Cake & Cafe Hub — Storefront, Supabase Live Menu & Online Checkout
   Shop No 55, Baunsalundi, Bhanjanagar, Odisha 761133 · +91 77355 66669
   ========================================================================== */

(() => {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const SUPABASE_URL = CONFIG.SUPABASE_URL || '';
  const SUPABASE_KEY = CONFIG.SUPABASE_PUBLISHABLE_KEY || '';
  const WHATSAPP_NUMBER = CONFIG.CAFE_WHATSAPP || '917735566669';

  const STORAGE_KEY = 'mahaveer_cafe_bag_v2';
  const RECENT_ORDERS_KEY = 'mahaveer_recent_orders_v1';
  const HISTORY_TOKEN_KEY = 'mahaveer_history_token_v1';
  const RECOVERY_CODE_KEY = 'mahaveer_recovery_code_v1';

  const supabaseClient =
    window.supabase && SUPABASE_URL && SUPABASE_KEY
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
      : null;

  // Store state hydrated from Supabase
  let storeSettings = {
    upi_enabled: false,
    upi_id: null,
    upi_payee_name: 'Mahaveer Cake & Cafe Hub',
    free_treat_threshold: 999,
    free_treat_options: ['Cold Cappuccino', 'Choco Lava'],
    is_accepting_orders: true,
  };
  let categories = [{ slug: 'all', name: 'All Items' }];
  let menuItems = [];
  let isMenuLoading = true;
  let menuLoadError = null;

  // UI state
  let activeCategory = 'all';
  let activeDiet = 'all';
  let searchQuery = '';
  let fulfillmentMode = 'pickup';
  let selectedPaymentMethod = 'cash_on_pickup';
  let selectedFreeTreat = 'Cold Cappuccino';
  let checkoutRequestId = null;
  let checkoutRequestSecret = null;
  let isSubmittingOrder = false;
  let lastTrackingUrl = '';
  let lastRecoveryCode = '';
  let toastTimer = null;

  // Per-card UI selections (keyed by product UUID)
  const cardSelections = new Map();

  // Bag entries store ONLY IDs & quantities (prices are always resolved from DB catalog / server!)
  // [{ key, product_id, variant_id, extra_cheese, qty }]
  let bag = loadBag();

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        case "'": return '&#39;';
        default: return ch;
      }
    });
  }

  function formatINR(amount) {
    return `₹${Number(amount).toLocaleString('en-IN')}`;
  }

  function makeUuid() {
    if (crypto && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function loadBag() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (e) =>
          e &&
          typeof e.product_id === 'string' &&
          Number.isInteger(Number(e.qty)) &&
          Number(e.qty) >= 1
      ).map((e) => ({
        key: e.key,
        product_id: e.product_id,
        variant_id: e.variant_id || null,
        extra_cheese: e.extra_cheese === true,
        qty: Math.min(50, Number(e.qty)),
      }));
    } catch {
      return [];
    }
  }

  function makeSecretToken() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function getHistoryToken() {
    try {
      return localStorage.getItem(HISTORY_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function setHistoryToken(token) {
    try {
      if (token) localStorage.setItem(HISTORY_TOKEN_KEY, token);
      else localStorage.removeItem(HISTORY_TOKEN_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function getSavedRecoveryCode() {
    try {
      return localStorage.getItem(RECOVERY_CODE_KEY) || '';
    } catch {
      return '';
    }
  }

  function setSavedRecoveryCode(code) {
    try {
      if (code) localStorage.setItem(RECOVERY_CODE_KEY, code);
      else localStorage.removeItem(RECOVERY_CODE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function saveBag() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bag));
    } catch {
      // Ignore storage errors
    }
  }

  function loadRecentOrders() {
    try {
      const raw = localStorage.getItem(RECENT_ORDERS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRecentOrder(entry) {
    try {
      const list = loadRecentOrders().filter((o) => o.order_number !== entry.order_number);
      list.unshift(entry);
      localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(list.slice(0, 15)));
    } catch {
      // Ignore storage errors
    }
  }

  // DOM refs
  const siteHeader = document.getElementById('siteHeader');
  const categoryTabs = document.getElementById('categoryTabs');
  const menuGrid = document.getElementById('menuGrid');
  const menuCountLabel = document.getElementById('menuCountLabel');
  const menuSearch = document.getElementById('menuSearch');
  const clearSearch = document.getElementById('clearSearch');
  const dietButtons = document.querySelectorAll('.diet-pill');

  const bagDialog = document.getElementById('bagDialog');
  const bagTitle = document.getElementById('bagTitle');
  const bagSubtitle = document.getElementById('bagSubtitle');
  const openBagBtn = document.getElementById('openBagBtn');
  const closeBagBtn = document.getElementById('closeBagBtn');
  const bagCountEl = document.getElementById('bagCount');

  const bagStepCart = document.getElementById('bagStepCart');
  const bagStepCheckout = document.getElementById('bagStepCheckout');
  const bagStepSuccess = document.getElementById('bagStepSuccess');

  const bagItemsEl = document.getElementById('bagItems');
  const bagFooterEl = document.getElementById('bagFooter');
  const bagSubtotalEl = document.getElementById('bagSubtotal');
  const perkProgressEl = document.getElementById('perkProgress');
  const perkTextEl = document.getElementById('perkText');
  const perkFillEl = document.getElementById('perkFill');
  const freebiePickerEl = document.getElementById('freebiePicker');
  const freebieOptionsEl = document.getElementById('freebieOptions');
  const recentOrdersBar = document.getElementById('recentOrdersBar');

  const proceedCheckoutBtn = document.getElementById('proceedCheckoutBtn');
  const backToCartBtn = document.getElementById('backToCartBtn');
  const fulfillmentButtons = document.querySelectorAll('.fulfillment-btn');
  const checkoutName = document.getElementById('checkoutName');
  const checkoutPhone = document.getElementById('checkoutPhone');
  const addressFieldWrap = document.getElementById('addressFieldWrap');
  const checkoutAddress = document.getElementById('checkoutAddress');
  const orderNoteEl = document.getElementById('orderNote');
  const paymentOptionsEl = document.getElementById('paymentOptions');
  const checkoutErrorEl = document.getElementById('checkoutError');
  const checkoutTotalEl = document.getElementById('checkoutTotal');
  const placeOrderBtn = document.getElementById('placeOrderBtn');

  const successHeading = document.getElementById('successHeading');
  const successMessage = document.getElementById('successMessage');
  const successOrderNumber = document.getElementById('successOrderNumber');
  const successStatus = document.getElementById('successStatus');
  const successFulfillmentRow = document.getElementById('successFulfillmentRow');
  const successFulfillment = document.getElementById('successFulfillment');
  const successPaymentRow = document.getElementById('successPaymentRow');
  const successPayment = document.getElementById('successPayment');
  const successItemsList = document.getElementById('successItemsList');
  const successTotal = document.getElementById('successTotal');
  const successFreebieRow = document.getElementById('successFreebieRow');
  const successFreebie = document.getElementById('successFreebie');
  const successUpiBox = document.getElementById('successUpiBox');
  const successUpiAmount = document.getElementById('successUpiAmount');
  const successUpiId = document.getElementById('successUpiId');
  const successUpiName = document.getElementById('successUpiName');
  const successNotificationNote = document.getElementById('successNotificationNote');
  const successRecoveryBox = document.getElementById('successRecoveryBox');
  const successRecoveryCode = document.getElementById('successRecoveryCode');
  const copyRecoveryCodeBtn = document.getElementById('copyRecoveryCodeBtn');
  const trackOrderLink = document.getElementById('trackOrderLink');
  const copyTrackingLinkBtn = document.getElementById('copyTrackingLinkBtn');
  const viewAllOrdersBtn = document.getElementById('viewAllOrdersBtn');
  const newOrderBtn = document.getElementById('newOrderBtn');

  const openOrdersBtn = document.getElementById('openOrdersBtn');
  const myOrdersCount = document.getElementById('myOrdersCount');
  const mobileOrdersBtn = document.getElementById('mobileOrdersBtn');
  const myOrdersDialog = document.getElementById('myOrdersDialog');
  const closeMyOrdersBtn = document.getElementById('closeMyOrdersBtn');
  const myOrdersSyncBanner = document.getElementById('myOrdersSyncBanner');
  const drawerRecoveryCode = document.getElementById('drawerRecoveryCode');
  const drawerCopyRecoveryBtn = document.getElementById('drawerCopyRecoveryBtn');
  const drawerCopyHistoryLinkBtn = document.getElementById('drawerCopyHistoryLinkBtn');
  const myOrdersList = document.getElementById('myOrdersList');
  const myOrdersFooter = document.getElementById('myOrdersFooter');
  const ordersRestoreDetails = document.getElementById('ordersRestoreDetails');
  const restoreHistoryForm = document.getElementById('restoreHistoryForm');
  const restoreCodeInput = document.getElementById('restoreCodeInput');
  const restoreCodeBtn = document.getElementById('restoreCodeBtn');
  const importOrderForm = document.getElementById('importOrderForm');
  const importTokenInput = document.getElementById('importTokenInput');
  const importOrderBtn = document.getElementById('importOrderBtn');
  const historyActionMsg = document.getElementById('historyActionMsg');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');

  const sendWhatsappBtn = document.getElementById('sendWhatsappOrder');
  const copyOrderBtn = document.getElementById('copyOrderBtn');
  const clearBagBtn = document.getElementById('clearBagBtn');

  const floatingBar = document.getElementById('floatingBar');
  const floatingOpenBag = document.getElementById('floatingOpenBag');
  const floatingCount = document.getElementById('floatingCount');
  const floatingTotal = document.getElementById('floatingTotal');

  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const mobileNav = document.getElementById('mobileNav');
  const closeMobileNav = document.getElementById('closeMobileNav');
  const cakeForm = document.getElementById('cakeForm');
  const cakeDateInput = document.getElementById('cakeDate');
  const toastEl = document.getElementById('toast');

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  }

  function showBagStep(step) {
    bagStepCart.hidden = step !== 'cart';
    bagStepCheckout.hidden = step !== 'checkout';
    bagStepSuccess.hidden = step !== 'success';

    if (step === 'cart') {
      bagTitle.textContent = 'Your Order';
      bagSubtitle.textContent = 'Order online & track live · No account needed';
    } else if (step === 'checkout') {
      bagTitle.textContent = 'Checkout';
      bagSubtitle.textContent = 'No login required · Verified pricing';
      checkoutErrorEl.hidden = true;
      renderPaymentOptions();
      updateCheckoutVisibility();
    } else {
      bagTitle.textContent = 'Order Confirmed';
      bagSubtitle.textContent = 'Track status live anytime';
    }
  }

  function openBag(step = 'cart') {
    showBagStep(step);
    renderRecentOrdersBar();
    if (typeof bagDialog.showModal === 'function') {
      if (!bagDialog.open) bagDialog.showModal();
    } else {
      bagDialog.setAttribute('open', '');
    }
  }

  function closeBag() {
    if (typeof bagDialog.close === 'function') {
      bagDialog.close();
    } else {
      bagDialog.removeAttribute('open');
    }
  }

  // Hydrate catalog + store settings from Supabase
  async function loadCatalog() {
    isMenuLoading = true;
    menuLoadError = null;
    renderMenu();

    if (!supabaseClient) {
      isMenuLoading = false;
      menuLoadError = 'Ordering configuration is unavailable right now.';
      renderMenu();
      return;
    }

    try {
      const [catRes, prodRes, varRes, settingsRes] = await Promise.all([
        supabaseClient.from('categories').select('id, name, slug, sort_order').order('sort_order', { ascending: true }),
        supabaseClient
          .from('products')
          .select('id, category_id, sku, name, description, price, image_url, badge, is_vegetarian, is_available, allow_extra_cheese, extra_cheese_price, sort_order')
          .eq('is_available', true)
          .order('sort_order', { ascending: true }),
        supabaseClient
          .from('product_variants')
          .select('id, product_id, label, price, is_default, is_available, sort_order')
          .eq('is_available', true)
          .order('sort_order', { ascending: true }),
        supabaseClient
          .from('store_settings')
          .select('upi_enabled, upi_id, upi_payee_name, free_treat_threshold, free_treat_options, is_accepting_orders')
          .eq('id', 1)
          .maybeSingle(),
      ]);

      if (catRes.error || prodRes.error || varRes.error) {
        throw new Error('Could not load live menu from server.');
      }

      if (settingsRes.data) {
        storeSettings = {
          ...storeSettings,
          ...settingsRes.data,
          free_treat_threshold: Number(settingsRes.data.free_treat_threshold ?? 999),
          free_treat_options: Array.isArray(settingsRes.data.free_treat_options) && settingsRes.data.free_treat_options.length
            ? settingsRes.data.free_treat_options
            : ['Cold Cappuccino', 'Choco Lava'],
        };
        selectedFreeTreat = storeSettings.free_treat_options[0];
      }

      const catById = new Map((catRes.data || []).map((c) => [c.id, c]));
      categories = [{ slug: 'all', name: 'All Items' }, ...(catRes.data || [])];

      const variantsByProd = new Map();
      (varRes.data || []).forEach((v) => {
        if (!variantsByProd.has(v.product_id)) variantsByProd.set(v.product_id, []);
        variantsByProd.get(v.product_id).push({
          id: v.id,
          label: v.label,
          price: Number(v.price),
          is_default: v.is_default,
        });
      });

      menuItems = (prodRes.data || []).map((p) => {
        const cat = catById.get(p.category_id);
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          category_slug: cat ? cat.slug : 'other',
          category_name: cat ? cat.name : 'Menu',
          desc: p.description || '',
          price: Number(p.price),
          image_url: p.image_url || null,
          badge: p.badge || null,
          diet: p.is_vegetarian ? 'veg' : 'nonveg',
          allow_extra_cheese: p.allow_extra_cheese,
          extra_cheese_price: Number(p.extra_cheese_price || 0),
          variants: variantsByProd.get(p.id) || [],
        };
      });

      // Prune bag entries that are no longer available in live catalog
      const validIds = new Set(menuItems.map((m) => m.id));
      bag = bag.filter((entry) => {
        if (!validIds.has(entry.product_id)) return false;
        const prod = menuItems.find((m) => m.id === entry.product_id);
        if (prod.variants.length > 0) {
          return prod.variants.some((v) => v.id === entry.variant_id);
        }
        return true;
      });
      saveBag();

      isMenuLoading = false;
      renderFreebieOptions();
      renderCategoryTabs();
      renderMenu({ animate: true });
      updateBagUI(false);
    } catch {
      isMenuLoading = false;
      menuLoadError = 'Unable to load the live menu right now. Please check your connection and try again.';
      renderCategoryTabs();
      renderMenu();
    }
  }

  function findProduct(productId) {
    return menuItems.find((m) => m.id === productId) || null;
  }

  function getSelection(item) {
    if (!cardSelections.has(item.id)) {
      const defIdx = item.variants.findIndex((v) => v.is_default);
      cardSelections.set(item.id, {
        variantIdx: defIdx >= 0 ? defIdx : 0,
        extraCheese: false,
      });
    }
    return cardSelections.get(item.id);
  }

  function getItemSelectionDetails(item) {
    const sel = getSelection(item);
    let variantId = null;
    let variantLabel = '';
    let price = item.price;

    if (item.variants.length > 0) {
      const chosen = item.variants[sel.variantIdx] || item.variants[0];
      variantId = chosen.id;
      variantLabel = chosen.label;
      price = chosen.price;
    }

    const extraCheese = item.allow_extra_cheese && sel.extraCheese;
    if (extraCheese) {
      price += item.extra_cheese_price;
    }

    const key = `${item.id}::${variantId || 'std'}::${extraCheese ? 'c1' : 'c0'}`;
    return { key, variantId, variantLabel, extraCheese, price };
  }

  function resolveBagEntry(entry) {
    const item = findProduct(entry.product_id);
    if (!item) return null;

    let variantLabel = '';
    let unitPrice = item.price;
    if (item.variants.length > 0) {
      const v = item.variants.find((x) => x.id === entry.variant_id);
      if (!v) return null;
      variantLabel = v.label;
      unitPrice = v.price;
    }

    const applyCheese = entry.extra_cheese && item.allow_extra_cheese;
    if (applyCheese) unitPrice += item.extra_cheese_price;

    return {
      key: entry.key,
      product_id: item.id,
      variant_id: entry.variant_id,
      name: item.name,
      variantLabel,
      extraCheese: applyCheese,
      unitPrice,
      qty: entry.qty,
      lineTotal: unitPrice * entry.qty,
    };
  }

  function getResolvedBag() {
    return bag.map(resolveBagEntry).filter(Boolean);
  }

  function getItemQty(key) {
    const found = bag.find((e) => e.key === key);
    return found ? found.qty : 0;
  }

  function addToBag(item) {
    const info = getItemSelectionDetails(item);
    const existing = bag.find((e) => e.key === info.key);

    if (existing) {
      existing.qty = Math.min(50, existing.qty + 1);
    } else {
      bag.push({
        key: info.key,
        product_id: item.id,
        variant_id: info.variantId,
        extra_cheese: info.extraCheese,
        qty: 1,
      });
    }

    checkoutRequestId = null; // Cart changed -> fresh idempotency key for next checkout
    saveBag();
    updateBagUI(true);
    renderMenu({ popStepperKey: info.key });
    showToast(`Added ${item.name}${info.variantLabel ? ` (${info.variantLabel})` : ''}`);
  }

  function updateQty(key, delta) {
    const idx = bag.findIndex((e) => e.key === key);
    if (idx === -1) return;
    bag[idx].qty += delta;
    if (bag[idx].qty <= 0) {
      bag.splice(idx, 1);
    } else if (bag[idx].qty > 50) {
      bag[idx].qty = 50;
    }
    checkoutRequestId = null;
    saveBag();
    updateBagUI(false);
    renderMenu();
  }

  function renderCategoryTabs() {
    categoryTabs.innerHTML = categories
      .map((cat) => {
        const isActive = cat.slug === activeCategory;
        return `<button
          type="button"
          class="cat-tab${isActive ? ' is-active' : ''}"
          role="tab"
          aria-selected="${isActive}"
          data-cat="${escapeHtml(cat.slug)}"
        >${escapeHtml(cat.name)}</button>`;
      })
      .join('');
  }

  function getFilteredItems() {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (activeCategory !== 'all' && item.category_slug !== activeCategory) return false;
      if (activeDiet !== 'all' && item.diet !== activeDiet) return false;
      if (q) {
        const hay = `${item.name} ${item.category_name} ${item.desc}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }

  function renderMenu({ animate = false, pulsePriceId = null, popStepperKey = null } = {}) {
    if (isMenuLoading) {
      menuCountLabel.textContent = 'Loading live menu...';
      menuGrid.innerHTML = Array.from({ length: 6 })
        .map(() => '<div class="menu-skeleton" aria-hidden="true"></div>')
        .join('');
      return;
    }

    if (menuLoadError) {
      menuCountLabel.textContent = 'Menu unavailable';
      menuGrid.innerHTML = `
        <div class="menu-empty">
          <h3>Could not load the menu</h3>
          <p>${escapeHtml(menuLoadError)}</p>
          <button type="button" class="btn btn--outline" id="retryMenuBtn">Try Again</button>
        </div>
      `;
      const retry = document.getElementById('retryMenuBtn');
      if (retry) retry.addEventListener('click', loadCatalog);
      return;
    }

    const filtered = getFilteredItems();
    const activeCatObj = categories.find((c) => c.slug === activeCategory);
    const pausedBanner = !storeSettings.is_accepting_orders
      ? '<div class="menu-paused-banner" style="grid-column: 1 / -1;">Online ordering is temporarily paused. You can still browse the menu or call +91 77355 66669.</div>'
      : '';

    menuCountLabel.textContent =
      activeCategory === 'all' && activeDiet === 'all' && !searchQuery.trim()
        ? `Showing all ${filtered.length} menu items`
        : `Showing ${filtered.length} item${filtered.length === 1 ? '' : 's'}${
            activeCategory !== 'all' && activeCatObj ? ` in ${activeCatObj.name}` : ''
          }`;

    if (!filtered.length) {
      menuGrid.innerHTML = `${pausedBanner}
        <div class="menu-empty">
          <h3>No dishes match your filter</h3>
          <p>Try clearing your search or switching back to all categories.</p>
          <button type="button" class="btn btn--outline" id="resetFiltersBtn">Show Full Menu</button>
        </div>
      `;
      const resetBtn = document.getElementById('resetFiltersBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          activeCategory = 'all';
          activeDiet = 'all';
          searchQuery = '';
          menuSearch.value = '';
          clearSearch.hidden = true;
          dietButtons.forEach((b) => b.classList.toggle('is-active', b.dataset.diet === 'all'));
          renderCategoryTabs();
          renderMenu({ animate: true });
        });
      }
      return;
    }

    menuGrid.innerHTML =
      pausedBanner +
      filtered
        .map((item, idx) => {
          const sel = getSelection(item);
          const info = getItemSelectionDetails(item);
          const qty = getItemQty(info.key);
          const fssaiClass = item.diet === 'nonveg' ? 'fssai-mark--nonveg' : 'fssai-mark--veg';
          const dietLabel = item.diet === 'nonveg' ? 'Non-Vegetarian' : 'Vegetarian';
          const stagger = Math.min(idx, 10);
          const enterClass = animate ? ' is-entering' : '';
          const priceClass = pulsePriceId === item.id ? ' is-updated' : '';
          const stepperPopClass = popStepperKey === info.key ? ' is-pop-in' : '';

          const sizeMarkup =
            item.variants.length > 0
              ? `<div class="menu-options" role="group" aria-label="Choose option for ${escapeHtml(item.name)}">
                  ${item.variants
                    .map(
                      (v, vIdx) => `<button
                        type="button"
                        class="variant-btn${sel.variantIdx === vIdx ? ' is-active' : ''}"
                        data-size-item="${escapeHtml(item.id)}"
                        data-size-idx="${vIdx}"
                      >${escapeHtml(v.label)} &middot; ${formatINR(v.price)}</button>`
                    )
                    .join('')}
                </div>`
              : '';

          const cheeseMarkup = item.allow_extra_cheese
            ? `<div class="menu-options">
                <label class="cheese-toggle">
                  <input
                    type="checkbox"
                    data-cheese-item="${escapeHtml(item.id)}"
                    ${sel.extraCheese ? 'checked' : ''}
                  />
                  <span>+ Extra Cheese (${formatINR(item.extra_cheese_price)})</span>
                </label>
              </div>`
            : '';

          const actionMarkup =
            qty > 0
              ? `<div class="qty-stepper${stepperPopClass}" aria-label="Quantity for ${escapeHtml(item.name)}">
                  <button type="button" data-dec-key="${escapeHtml(info.key)}" aria-label="Decrease quantity">&minus;</button>
                  <span>${qty}</span>
                  <button type="button" data-inc-key="${escapeHtml(info.key)}" aria-label="Increase quantity">+</button>
                </div>`
              : `<button type="button" class="add-btn" data-add-item="${escapeHtml(item.id)}">+ Add</button>`;

          const hasImg = Boolean(item.image_url);
          const mediaMarkup = hasImg
            ? `<div class="menu-card__media">
                <img
                  class="menu-card__img"
                  src="${escapeHtml(item.image_url)}"
                  alt="${escapeHtml(item.name)}"
                  loading="lazy"
                  decoding="async"
                  width="480"
                  height="300"
                  onerror="this.closest('.menu-card__media').hidden = true;"
                />
                ${item.badge ? `<span class="menu-card__badge menu-card__badge--overlay">${escapeHtml(item.badge)}</span>` : ''}
              </div>`
            : '';

          return `<article class="menu-card${enterClass}" style="--stagger: ${stagger}" data-item-id="${escapeHtml(item.id)}">
            ${mediaMarkup}
            <div class="menu-card__body">
              <div>
                <div class="menu-card__top">
                  <div class="menu-card__title-wrap">
                    <div class="menu-card__meta-line">
                      <span class="fssai-mark ${fssaiClass}" title="${dietLabel}" aria-label="${dietLabel}"></span>
                      <span>${escapeHtml(item.category_name)}</span>
                    </div>
                    <h3 class="menu-card__name">${escapeHtml(item.name)}</h3>
                  </div>
                  ${!hasImg && item.badge ? `<span class="menu-card__badge">${escapeHtml(item.badge)}</span>` : ''}
                </div>
                ${item.desc ? `<p class="menu-card__desc">${escapeHtml(item.desc)}</p>` : ''}
              </div>
              <div>
                ${sizeMarkup}
                ${cheeseMarkup}
                <div class="menu-card__foot" style="margin-top: ${sizeMarkup || cheeseMarkup ? '12px' : '0'};">
                  <span class="menu-price${priceClass}">${formatINR(info.price)}</span>
                  ${actionMarkup}
                </div>
              </div>
            </div>
          </article>`;
        })
        .join('');
  }

  function renderFreebieOptions() {
    if (!freebieOptionsEl) return;
    freebieOptionsEl.innerHTML = storeSettings.free_treat_options
      .map(
        (opt, i) => `<label>
          <input type="radio" name="freebie" value="${escapeHtml(opt)}" ${i === 0 ? 'checked' : ''} />
          <span>${escapeHtml(opt)}</span>
        </label>`
      )
      .join('');
    freebieOptionsEl.querySelectorAll('input[name="freebie"]').forEach((input) => {
      input.addEventListener('change', () => {
        selectedFreeTreat = input.value;
      });
    });
  }

  function renderPaymentOptions() {
    const options = [];
    if (fulfillmentMode === 'pickup') {
      options.push({
        value: 'cash_on_pickup',
        label: 'Cash on Pickup',
        sub: 'Pay at the counter when collecting your order',
      });
    } else {
      options.push({
        value: 'cash_on_delivery',
        label: 'Cash on Delivery',
        sub: 'Pay cash when your order arrives',
      });
    }
    if (storeSettings.upi_enabled && storeSettings.upi_id) {
      options.push({
        value: 'upi',
        label: 'Direct UPI Payment',
        sub: `Pay directly to ${storeSettings.upi_payee_name} (cafe confirms payment)`,
      });
    }

    if (!options.some((o) => o.value === selectedPaymentMethod)) {
      selectedPaymentMethod = options[0].value;
    }

    paymentOptionsEl.innerHTML = options
      .map(
        (o) => `<label class="payment-option">
          <input type="radio" name="payment_method" value="${escapeHtml(o.value)}" ${
            o.value === selectedPaymentMethod ? 'checked' : ''
          } />
          <span>
            ${escapeHtml(o.label)}
            <span class="payment-option__sub">${escapeHtml(o.sub)}</span>
          </span>
        </label>`
      )
      .join('');

    paymentOptionsEl.querySelectorAll('input[name="payment_method"]').forEach((input) => {
      input.addEventListener('change', () => {
        selectedPaymentMethod = input.value;
      });
    });
  }

  function updateCheckoutVisibility() {
    const isDelivery = fulfillmentMode === 'delivery';
    addressFieldWrap.hidden = !isDelivery;
    checkoutAddress.required = isDelivery;
    fulfillmentButtons.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === fulfillmentMode);
    });
  }

  const STATUS_LABELS = {
    pending: 'Pending',
    accepted: 'Accepted',
    rejected: 'Rejected',
    preparing: 'Preparing',
    ready: 'Ready',
    out_for_delivery: 'Out for Delivery',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };

  const PAYMENT_LABELS = {
    cash_on_pickup: 'Cash on Pickup',
    cash_on_delivery: 'Cash on Delivery',
    upi: 'Direct UPI',
  };

  function formatISTShort(iso) {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(iso));
    } catch {
      return '';
    }
  }

  const PAYMENT_STATUS_LABELS = {
    unpaid: 'Unpaid',
    pending_verification: 'Awaiting Verification',
    paid: 'Paid',
  };

  function showHistoryActionMsg(msg, isError = false) {
    if (!historyActionMsg) return;
    historyActionMsg.textContent = msg;
    historyActionMsg.classList.toggle('is-error', Boolean(isError));
    historyActionMsg.hidden = false;
  }

  function renderDrawerSyncBanner() {
    if (!myOrdersSyncBanner || !drawerRecoveryCode) return;
    const savedCode = getSavedRecoveryCode();
    const hasSession = Boolean(getHistoryToken());
    if (savedCode) {
      myOrdersSyncBanner.hidden = false;
      drawerRecoveryCode.textContent = savedCode;
      if (drawerCopyHistoryLinkBtn) drawerCopyHistoryLinkBtn.hidden = !hasSession;
    } else if (hasSession) {
      myOrdersSyncBanner.hidden = false;
      drawerRecoveryCode.textContent = 'Synced on this device';
      if (drawerCopyRecoveryBtn) drawerCopyRecoveryBtn.hidden = true;
      if (drawerCopyHistoryLinkBtn) drawerCopyHistoryLinkBtn.hidden = false;
    } else {
      myOrdersSyncBanner.hidden = true;
    }
    if (savedCode && drawerCopyRecoveryBtn) drawerCopyRecoveryBtn.hidden = false;
  }

  function renderRecentOrdersBar() {
    const recent = loadRecentOrders();
    const hasVault = Boolean(getHistoryToken());
    if (openOrdersBtn && myOrdersCount) {
      openOrdersBtn.hidden = recent.length === 0 && !hasVault;
      myOrdersCount.textContent = String(recent.length);
    }
    if (!recent.length) {
      recentOrdersBar.hidden = true;
      return;
    }
    const latest = recent[0];
    recentOrdersBar.hidden = false;
    recentOrdersBar.innerHTML = `
      <span>Last order: <strong>${escapeHtml(latest.order_number)}</strong></span>
      <button type="button" class="recent-orders-bar__btn" id="openMyOrdersFromBag">My Orders (${recent.length}) &rarr;</button>
    `;
    const btn = document.getElementById('openMyOrdersFromBag');
    if (btn) {
      btn.addEventListener('click', () => {
        closeBag();
        openMyOrders();
      });
    }
  }

  function renderMyOrdersList(orders) {
    renderDrawerSyncBanner();
    const hasVault = Boolean(getHistoryToken());
    if (!orders.length) {
      myOrdersList.innerHTML = `
        <div class="bag-empty">
          <p class="bag-empty__title">No orders yet</p>
          <p class="bag-empty__text">Orders you place are saved securely in our database. Use your Recovery Code below to load orders from another device.</p>
        </div>
      `;
      myOrdersFooter.hidden = !hasVault;
      return;
    }

    myOrdersFooter.hidden = false;
    myOrdersList.innerHTML = orders
      .map((o) => {
        const status = o.order_status || 'pending';
        const payStatus = o.payment_status || '';
        const trackHref = o.tracking_path || (o.tracking_token ? `track/?token=${encodeURIComponent(o.tracking_token)}` : '');
        const itemsText = Array.isArray(o.items) && o.items.length
          ? o.items
              .map((i) => {
                const opts = [i.variant_label, i.extra_cheese ? 'Extra Cheese' : ''].filter(Boolean).join(', ');
                return `${i.quantity}× ${i.product_name}${opts ? ` (${opts})` : ''}`;
              })
              .join(', ')
          : '';
        return `<article class="history-card">
          <div class="history-card__top">
            <div>
              <h3 class="history-card__num">${escapeHtml(o.order_number)}</h3>
              <p class="history-card__time">${escapeHtml(formatISTShort(o.created_at))}${
                o.fulfillment_type ? ` · ${o.fulfillment_type === 'delivery' ? 'Delivery' : 'Pickup'}` : ''
              }</p>
            </div>
            <div class="history-card__badges">
              <span class="status-badge status-badge--${escapeHtml(status)}">${escapeHtml(STATUS_LABELS[status] || status)}</span>
              ${
                payStatus
                  ? `<span class="history-pay-pill${payStatus === 'paid' ? ' history-pay-pill--paid' : ''}">${escapeHtml(PAYMENT_STATUS_LABELS[payStatus] || payStatus)}</span>`
                  : ''
              }
            </div>
          </div>
          ${itemsText ? `<p class="history-card__items">${escapeHtml(itemsText)}</p>` : ''}
          <div class="history-card__foot">
            <span class="history-card__total">${formatINR(o.total_amount || 0)}</span>
            <div class="history-card__actions">
              ${
                status === 'completed' && trackHref
                  ? o.feedback_submitted
                    ? '<span class="history-rated-pill">Rated &#10003;</span>'
                    : `<a href="${escapeHtml(trackHref)}#feedbackSection" class="btn history-rate-btn">Rate Order &#9733;</a>`
                  : ''
              }
              ${
                trackHref
                  ? `<a href="${escapeHtml(trackHref)}" class="btn btn--primary history-track-btn">${
                      status === 'completed' ? 'View Order &rarr;' : 'Track Order &rarr;'
                    }</a>`
                  : '<span class="history-card__time">Link unavailable</span>'
              }
            </div>
          </div>
        </article>`;
      })
      .join('');
  }

  function cacheOrdersLocally(orders) {
    try {
      localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify((orders || []).slice(0, 30)));
    } catch {
      // Ignore storage errors
    }
    renderRecentOrdersBar();
  }

  async function refreshMyOrdersFromServer() {
    if (!SUPABASE_URL || !SUPABASE_KEY) return;
    const historyToken = getHistoryToken();

    // Primary source of truth: PostgreSQL guest order vault via `get-order-history`
    if (historyToken) {
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/get-order-history`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_KEY,
          },
          body: JSON.stringify({ action: 'list', history_token: historyToken }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.orders)) {
          cacheOrdersLocally(data.orders);
          renderMyOrdersList(data.orders);
          return;
        }
        if (res.status === 404 || res.status === 401) {
          showHistoryActionMsg(
            data.error || 'Session expired. Enter your Recovery Code below to restore orders.',
            true
          );
          if (ordersRestoreDetails) ordersRestoreDetails.open = true;
        }
      } catch {
        // Fall through to cached local fallback if offline
      }
    }

    // Fallback for pre-migration local orders or temporary offline mode
    const orders = loadRecentOrders();
    if (!orders.length) return;
    const updated = await Promise.all(
      orders.map(async (o) => {
        let token = o.tracking_token || '';
        if (!token && o.tracking_path) {
          try {
            token = new URL(o.tracking_path, window.location.href).searchParams.get('token') || '';
          } catch {
            token = '';
          }
        }
        if (!token) return o;
        try {
          const res = await fetch(`${SUPABASE_URL}/functions/v1/track-order`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              apikey: SUPABASE_KEY,
            },
            body: JSON.stringify({ token }),
          });
          if (!res.ok) return o;
          const live = await res.json().catch(() => null);
          if (!live || !live.order_status) return o;
          return {
            ...o,
            tracking_token: token,
            order_number: live.order_number || o.order_number,
            fulfillment_type: live.fulfillment_type || o.fulfillment_type,
            payment_method: live.payment_method || o.payment_method,
            order_status: live.order_status,
            payment_status: live.payment_status,
            feedback_submitted: Boolean(live.feedback_submitted),
            total_amount: live.total_amount,
            created_at: live.created_at || o.created_at,
            items: Array.isArray(live.items) && live.items.length ? live.items : o.items,
          };
        } catch {
          return o;
        }
      })
    );

    if (!loadRecentOrders().length && !getHistoryToken()) return;
    cacheOrdersLocally(updated);
    renderMyOrdersList(updated);
  }

  function openMyOrders() {
    if (historyActionMsg) historyActionMsg.hidden = true;
    const orders = loadRecentOrders();
    renderMyOrdersList(orders);
    if (typeof myOrdersDialog.showModal === 'function') {
      if (!myOrdersDialog.open) myOrdersDialog.showModal();
    } else {
      myOrdersDialog.setAttribute('open', '');
    }
    if (orders.length || getHistoryToken()) refreshMyOrdersFromServer();
  }

  function updateBagUI(popBadge) {
    const resolved = getResolvedBag();
    const totalCount = resolved.reduce((sum, item) => sum + item.qty, 0);
    const subtotal = resolved.reduce((sum, item) => sum + item.lineTotal, 0);

    bagCountEl.textContent = String(totalCount);
    if (popBadge) {
      bagCountEl.classList.remove('is-pop');
      void bagCountEl.offsetWidth;
      bagCountEl.classList.add('is-pop');
    }

    if (totalCount > 0) {
      floatingBar.hidden = false;
      floatingCount.textContent = `${totalCount} item${totalCount === 1 ? '' : 's'}`;
      floatingTotal.textContent = formatINR(subtotal);
    } else {
      floatingBar.hidden = true;
    }

    const threshold = Number(storeSettings.free_treat_threshold || 999);
    const remaining = Math.max(0, threshold - subtotal);
    const pct = Math.min(100, threshold > 0 ? (subtotal / threshold) * 100 : 100);
    perkFillEl.style.width = `${pct}%`;

    if (subtotal >= threshold && totalCount > 0) {
      perkProgressEl.classList.add('is-unlocked');
      perkTextEl.innerHTML = `<strong>Unlocked!</strong> You earned a FREE ${escapeHtml(
        storeSettings.free_treat_options.join(' or ')
      )}.`;
      freebiePickerEl.hidden = false;
    } else {
      perkProgressEl.classList.remove('is-unlocked');
      perkTextEl.innerHTML = `Add <strong>${formatINR(remaining)}</strong> more for a FREE ${escapeHtml(
        storeSettings.free_treat_options.join(' or ')
      )}!`;
      freebiePickerEl.hidden = true;
    }

    if (!resolved.length) {
      bagItemsEl.innerHTML = `
        <div class="bag-empty">
          <p class="bag-empty__title">Your bag is empty</p>
          <p class="bag-empty__text">Add pizzas, burgers, shakes, or a value combo from the menu to get started.</p>
        </div>
      `;
      bagFooterEl.hidden = true;
      checkoutTotalEl.textContent = formatINR(0);
      return;
    }

    bagFooterEl.hidden = false;
    bagSubtotalEl.textContent = formatINR(subtotal);
    checkoutTotalEl.textContent = formatINR(subtotal);

    bagItemsEl.innerHTML = resolved
      .map((entry) => {
        const metaParts = [];
        if (entry.variantLabel) metaParts.push(entry.variantLabel);
        if (entry.extraCheese) metaParts.push('Extra Cheese');
        metaParts.push(`${formatINR(entry.unitPrice)} each`);

        return `<div class="bag-item">
          <div class="bag-item__info">
            <h3 class="bag-item__name">${escapeHtml(entry.name)}</h3>
            <div class="bag-item__meta">${escapeHtml(metaParts.join(' · '))}</div>
          </div>
          <div class="bag-item__right">
            <span class="bag-item__price">${formatINR(entry.lineTotal)}</span>
            <div class="qty-stepper" aria-label="Adjust quantity for ${escapeHtml(entry.name)}">
              <button type="button" data-bag-dec="${escapeHtml(entry.key)}" aria-label="Decrease quantity">&minus;</button>
              <span>${entry.qty}</span>
              <button type="button" data-bag-inc="${escapeHtml(entry.key)}" aria-label="Increase quantity">+</button>
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function buildOrderMessage() {
    const resolved = getResolvedBag();
    const subtotal = resolved.reduce((sum, item) => sum + item.lineTotal, 0);
    const modeLabel = fulfillmentMode === 'delivery' ? 'Home Delivery' : 'Pickup';
    const lines = [
      'Hi Mahaveer Cake & Cafe Hub!',
      `I would like to place a *${modeLabel}* order:`,
      '',
    ];

    resolved.forEach((entry, idx) => {
      const extras = [entry.variantLabel, entry.extraCheese ? 'Extra Cheese' : ''].filter(Boolean).join(', ');
      lines.push(
        `${idx + 1}. ${entry.name}${extras ? ` (${extras})` : ''} x ${entry.qty} = ${formatINR(entry.lineTotal)}`
      );
    });

    if (subtotal >= storeSettings.free_treat_threshold) {
      lines.push(`*Complimentary Perk:* Free ${selectedFreeTreat}`);
    }

    lines.push('');
    lines.push(`*Estimated Total:* ${formatINR(subtotal)}`);
    const note = orderNoteEl.value.trim();
    if (note) lines.push(`*Note:* ${note}`);
    lines.push('');
    lines.push('Please confirm availability and time. Thank you!');
    return lines.join('\n');
  }

  // Submit real order to Supabase Edge Function `create-order`
  async function handleCheckoutSubmit(e) {
    e.preventDefault();
    if (isSubmittingOrder) return;

    checkoutErrorEl.hidden = true;
    if (!bagStepCheckout.reportValidity()) return;

    const resolved = getResolvedBag();
    if (!resolved.length) {
      checkoutErrorEl.textContent = 'Your bag is empty. Please add an item first.';
      checkoutErrorEl.hidden = false;
      return;
    }

    if (!storeSettings.is_accepting_orders) {
      checkoutErrorEl.textContent = 'Online ordering is temporarily paused. Please call us directly.';
      checkoutErrorEl.hidden = false;
      return;
    }

    if (!checkoutRequestId) {
      checkoutRequestId = makeUuid();
      checkoutRequestSecret = makeSecretToken();
    }

    const subtotal = resolved.reduce((sum, i) => sum + i.lineTotal, 0);
    const currentHistoryToken = getHistoryToken();
    const payload = {
      client_request_id: checkoutRequestId,
      client_request_secret: checkoutRequestSecret,
      history_token: currentHistoryToken || undefined,
      customer_name: checkoutName.value.trim(),
      customer_phone: checkoutPhone.value.trim(),
      fulfillment_type: fulfillmentMode,
      delivery_address: fulfillmentMode === 'delivery' ? checkoutAddress.value.trim() : null,
      special_instructions: orderNoteEl.value.trim() || null,
      payment_method: selectedPaymentMethod,
      free_treat_selected:
        subtotal >= storeSettings.free_treat_threshold ? selectedFreeTreat : null,
      // Send ONLY IDs, variant, extra_cheese, and quantity — NEVER trust browser prices!
      items: resolved.map((i) => ({
        product_id: i.product_id,
        variant_id: i.variant_id,
        extra_cheese: i.extraCheese,
        quantity: i.qty,
      })),
    };

    isSubmittingOrder = true;
    placeOrderBtn.disabled = true;
    placeOrderBtn.textContent = 'Placing Order...';

    try {
      const response = await fetch(`${SUPABASE_URL}/functions/v1/create-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
        },
        body: JSON.stringify(payload),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result || !result.order_number) {
        throw new Error(result.error || 'Could not confirm your order. Please try again or call the cafe.');
      }

      if (!result.duplicate && !result.tracking_token && !result.tracking_path) {
        throw new Error('Order response was incomplete. Please call +91 77355 66669 to confirm.');
      }

      // Persist PostgreSQL guest order history credentials when newly issued
      if (result.history_token) {
        setHistoryToken(result.history_token);
      }
      if (result.recovery_code) {
        setSavedRecoveryCode(result.recovery_code);
        lastRecoveryCode = result.recovery_code;
      } else {
        lastRecoveryCode = getSavedRecoveryCode();
      }

      const hasTracking = Boolean(result.tracking_token || result.tracking_path);
      const isVerifiedDup = Boolean(result.duplicate && result.verified_owner !== false && hasTracking);

      if (result.duplicate && !isVerifiedDup) {
        const dupStatus = result.order_status || 'pending';
        successHeading.textContent = 'Order Already Placed';
        successMessage.textContent = result.message || 'This order was already submitted safely.';
        successOrderNumber.textContent = result.order_number;
        successStatus.className = `status-badge status-badge--${dupStatus}`;
        successStatus.textContent = STATUS_LABELS[dupStatus] || dupStatus;
        successFulfillmentRow.hidden = true;
        successPaymentRow.hidden = true;
        successItemsList.hidden = true;
        successTotal.textContent = result.total_amount ? formatINR(result.total_amount) : '—';
        successFreebieRow.hidden = true;
        successUpiBox.hidden = true;
        if (successNotificationNote) successNotificationNote.hidden = true;
        if (successRecoveryBox) successRecoveryBox.hidden = true;
        trackOrderLink.hidden = true;
        copyTrackingLinkBtn.hidden = true;
      } else {
        const trackingToken = result.tracking_token || '';
        const trackingPath = result.tracking_path || `track/?token=${encodeURIComponent(trackingToken)}`;
        lastTrackingUrl = new URL(trackingPath, window.location.href).href;
        const confirmedStatus = result.order_status || 'pending';
        const confirmedFulfillment = result.fulfillment_type || fulfillmentMode;
        const confirmedPayment = result.payment_method || selectedPaymentMethod;
        const confirmedItems = Array.isArray(result.items) && result.items.length
          ? result.items
          : resolved.map((i) => ({
              product_name: i.name,
              variant_label: i.variantLabel || null,
              extra_cheese: i.extraCheese,
              quantity: i.qty,
              unit_price: i.unitPrice,
              subtotal: i.lineTotal,
            }));

        saveRecentOrder({
          order_number: result.order_number,
          tracking_token: trackingToken,
          tracking_path: trackingPath,
          total_amount: result.total_amount,
          fulfillment_type: confirmedFulfillment,
          payment_method: confirmedPayment,
          payment_status: result.payment_status || 'unpaid',
          order_status: confirmedStatus,
          items: confirmedItems,
          created_at: result.created_at || new Date().toISOString(),
        });

        successHeading.textContent = result.duplicate ? 'Order Already Placed!' : 'Order Confirmed!';
        successMessage.textContent = result.duplicate
          ? result.message || 'This order was already placed safely. Here is your live tracking link.'
          : 'Your order is pending confirmation by Mahaveer Cake & Cafe Hub.';
        successOrderNumber.textContent = result.order_number;
        successStatus.className = `status-badge status-badge--${confirmedStatus}`;
        successStatus.textContent = STATUS_LABELS[confirmedStatus] || confirmedStatus;
        successFulfillmentRow.hidden = false;
        successFulfillment.textContent = confirmedFulfillment === 'delivery' ? 'Home Delivery' : 'Pickup';
        successPaymentRow.hidden = false;
        successPayment.textContent = PAYMENT_LABELS[confirmedPayment] || confirmedPayment;

        successItemsList.hidden = false;
        successItemsList.innerHTML = confirmedItems
          .map((item) => {
            const opts = [item.variant_label, item.extra_cheese ? 'Extra Cheese' : ''].filter(Boolean).join(', ');
            return `<li>
              <span>${escapeHtml(item.quantity)}&times; ${escapeHtml(item.product_name)}${opts ? ` (${escapeHtml(opts)})` : ''}</span>
              <strong>${formatINR(item.subtotal)}</strong>
            </li>`;
          })
          .join('');

        successTotal.textContent = formatINR(result.total_amount);

        if (result.free_treat_selected) {
          successFreebieRow.hidden = false;
          successFreebie.textContent = `Free ${result.free_treat_selected}`;
        } else {
          successFreebieRow.hidden = true;
        }

        if (result.upi_details && result.upi_details.upi_id) {
          successUpiBox.hidden = false;
          successUpiAmount.textContent = formatINR(result.upi_details.amount);
          successUpiId.textContent = result.upi_details.upi_id;
          successUpiName.textContent = result.upi_details.payee_name || 'Mahaveer Cake & Cafe Hub';
        } else {
          successUpiBox.hidden = true;
        }

        // Honest WhatsApp notification status note
        if (successNotificationNote) {
          const notifStatus = result.notification?.status;
          if (notifStatus === 'sent') {
            successNotificationNote.textContent =
              'WhatsApp order confirmation sent. You will receive updates as your order progresses.';
            successNotificationNote.hidden = false;
          } else if (notifStatus === 'skipped_unconfigured' || notifStatus === 'failed') {
            successNotificationNote.textContent =
              'Live order tracking is active below. Automatic WhatsApp alerts are currently unavailable — please keep this tracking link open.';
            successNotificationNote.hidden = false;
          } else {
            successNotificationNote.hidden = true;
          }
        }

        // Recovery code card (cross-device order history)
        if (successRecoveryBox && successRecoveryCode) {
          if (lastRecoveryCode) {
            successRecoveryBox.hidden = false;
            successRecoveryCode.textContent = lastRecoveryCode;
          } else {
            successRecoveryBox.hidden = true;
          }
        }

        trackOrderLink.hidden = false;
        copyTrackingLinkBtn.hidden = false;
        trackOrderLink.href = lastTrackingUrl;
      }

      // Clear bag & reset checkout attempt ID/secret after confirmed creation
      bag = [];
      checkoutRequestId = null;
      checkoutRequestSecret = null;
      saveBag();
      orderNoteEl.value = '';
      updateBagUI(false);
      renderMenu();
      renderRecentOrdersBar();
      showBagStep('success');
      showToast(`Order ${result.order_number} placed!`);
    } catch (err) {
      checkoutErrorEl.textContent = err.message || 'Something went wrong while placing your order.';
      checkoutErrorEl.hidden = false;
    } finally {
      isSubmittingOrder = false;
      placeOrderBtn.disabled = false;
      placeOrderBtn.textContent = 'Place Order';
    }
  }

  // Event bindings
  categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    renderCategoryTabs();
    renderMenu({ animate: true });
    btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });

  document.querySelectorAll('[data-jump-cat]').forEach((link) => {
    link.addEventListener('click', () => {
      const legacyMap = { Pizza: 'pizza', Drinks: 'drinks' };
      activeCategory = legacyMap[link.dataset.jumpCat] || link.dataset.jumpCat.toLowerCase();
      renderCategoryTabs();
      renderMenu({ animate: true });
    });
  });

  document.querySelectorAll('[data-add-combo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const comboSku = btn.dataset.addCombo;
      const item = menuItems.find((m) => m.sku === comboSku);
      if (item) {
        addToBag(item);
        openBag('cart');
      } else {
        showToast('Please wait a moment while the menu loads.');
      }
    });
  });

  dietButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeDiet = btn.dataset.diet;
      dietButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
      renderMenu({ animate: true });
    });
  });

  menuSearch.addEventListener('input', () => {
    searchQuery = menuSearch.value;
    clearSearch.hidden = !searchQuery.length;
    renderMenu({ animate: true });
  });

  clearSearch.addEventListener('click', () => {
    searchQuery = '';
    menuSearch.value = '';
    clearSearch.hidden = true;
    menuSearch.focus();
    renderMenu({ animate: true });
  });

  menuGrid.addEventListener('click', (e) => {
    const sizeBtn = e.target.closest('[data-size-item]');
    if (sizeBtn) {
      const item = findProduct(sizeBtn.dataset.sizeItem);
      if (!item) return;
      getSelection(item).variantIdx = Number(sizeBtn.dataset.sizeIdx);
      renderMenu({ pulsePriceId: item.id });
      return;
    }

    const addBtn = e.target.closest('[data-add-item]');
    if (addBtn) {
      const item = findProduct(addBtn.dataset.addItem);
      if (item) addToBag(item);
      return;
    }

    const incBtn = e.target.closest('[data-inc-key]');
    if (incBtn) {
      updateQty(incBtn.dataset.incKey, 1);
      return;
    }

    const decBtn = e.target.closest('[data-dec-key]');
    if (decBtn) {
      updateQty(decBtn.dataset.decKey, -1);
    }
  });

  menuGrid.addEventListener('change', (e) => {
    const cheeseInput = e.target.closest('[data-cheese-item]');
    if (!cheeseInput) return;
    const item = findProduct(cheeseInput.dataset.cheeseItem);
    if (!item) return;
    getSelection(item).extraCheese = cheeseInput.checked;
    renderMenu({ pulsePriceId: item.id });
  });

  openBagBtn.addEventListener('click', () => openBag('cart'));
  floatingOpenBag.addEventListener('click', () => openBag('cart'));
  closeBagBtn.addEventListener('click', closeBag);
  bagDialog.addEventListener('click', (e) => {
    if (e.target === bagDialog) closeBag();
  });

  bagItemsEl.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-bag-inc]');
    if (inc) {
      updateQty(inc.dataset.bagInc, 1);
      return;
    }
    const dec = e.target.closest('[data-bag-dec]');
    if (dec) {
      updateQty(dec.dataset.bagDec, -1);
    }
  });

  proceedCheckoutBtn.addEventListener('click', () => {
    if (!getResolvedBag().length) return;
    showBagStep('checkout');
  });

  backToCartBtn.addEventListener('click', () => showBagStep('cart'));

  fulfillmentButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      fulfillmentMode = btn.dataset.mode;
      renderPaymentOptions();
      updateCheckoutVisibility();
    });
  });

  bagStepCheckout.addEventListener('submit', handleCheckoutSubmit);

  copyTrackingLinkBtn.addEventListener('click', async () => {
    if (!lastTrackingUrl) return;
    try {
      await navigator.clipboard.writeText(lastTrackingUrl);
      showToast('Tracking link copied!');
    } catch {
      showToast('Copy the URL from the tracking page.');
    }
  });

  newOrderBtn.addEventListener('click', () => {
    closeBag();
    showBagStep('cart');
  });

  if (viewAllOrdersBtn) {
    viewAllOrdersBtn.addEventListener('click', () => {
      closeBag();
      showBagStep('cart');
      openMyOrders();
    });
  }

  if (openOrdersBtn) openOrdersBtn.addEventListener('click', openMyOrders);
  if (mobileOrdersBtn) {
    mobileOrdersBtn.addEventListener('click', () => {
      toggleMobileNav(false);
      openMyOrders();
    });
  }
  if (closeMyOrdersBtn) closeMyOrdersBtn.addEventListener('click', () => myOrdersDialog.close());
  if (myOrdersDialog) {
    myOrdersDialog.addEventListener('click', (e) => {
      if (e.target === myOrdersDialog) myOrdersDialog.close();
    });
  }
  if (copyRecoveryCodeBtn) {
    copyRecoveryCodeBtn.addEventListener('click', async () => {
      if (!lastRecoveryCode) return;
      try {
        await navigator.clipboard.writeText(lastRecoveryCode);
        showToast('Recovery code copied!');
      } catch {
        showToast('Select and copy the recovery code shown.');
      }
    });
  }

  if (drawerCopyRecoveryBtn) {
    drawerCopyRecoveryBtn.addEventListener('click', async () => {
      const code = getSavedRecoveryCode();
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        showToast('Recovery code copied!');
      } catch {
        showToast('Select and copy the recovery code shown.');
      }
    });
  }

  if (drawerCopyHistoryLinkBtn) {
    drawerCopyHistoryLinkBtn.addEventListener('click', async () => {
      const token = getHistoryToken();
      if (!token) return;
      const url = new URL(`?history=${encodeURIComponent(token)}`, window.location.origin + window.location.pathname).href;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Private history link copied!');
      } catch {
        showToast('Could not copy automatically — save your Recovery Code.');
      }
    });
  }

  if (restoreHistoryForm) {
    restoreHistoryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = restoreCodeInput.value.trim();
      if (!code || !SUPABASE_URL || !SUPABASE_KEY) return;
      restoreCodeBtn.disabled = true;
      restoreCodeBtn.textContent = '...';
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/get-order-history`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_KEY,
          },
          body: JSON.stringify({ action: 'list', recovery_code: code }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showHistoryActionMsg(data.error || 'Could not restore order history.', true);
          return;
        }
        if (data.history_token) setHistoryToken(data.history_token);
        setSavedRecoveryCode(code.toUpperCase());
        const orders = Array.isArray(data.orders) ? data.orders : [];
        cacheOrdersLocally(orders);
        renderMyOrdersList(orders);
        restoreCodeInput.value = '';
        showHistoryActionMsg(`Restored ${orders.length} order${orders.length === 1 ? '' : 's'} from database!`);
      } catch {
        showHistoryActionMsg('Connection error. Please try again.', true);
      } finally {
        restoreCodeBtn.disabled = false;
        restoreCodeBtn.textContent = 'Restore';
      }
    });
  }

  if (importOrderForm) {
    importOrderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = importTokenInput.value.trim();
      if (!raw || !SUPABASE_URL || !SUPABASE_KEY) return;
      importOrderBtn.disabled = true;
      importOrderBtn.textContent = '...';
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/get-order-history`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_KEY,
          },
          body: JSON.stringify({
            action: 'link_order',
            tracking_token: raw,
            history_token: getHistoryToken() || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showHistoryActionMsg(data.error || 'Could not import order.', true);
          return;
        }
        if (data.history_token) setHistoryToken(data.history_token);
        if (data.recovery_code) setSavedRecoveryCode(data.recovery_code);
        const orders = Array.isArray(data.orders) ? data.orders : [];
        cacheOrdersLocally(orders);
        renderMyOrdersList(orders);
        importTokenInput.value = '';
        showHistoryActionMsg('Order imported into your permanent history!');
      } catch {
        showHistoryActionMsg('Connection error. Please try again.', true);
      } finally {
        importOrderBtn.disabled = false;
        importOrderBtn.textContent = 'Import';
      }
    });
  }

  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', () => {
      if (!window.confirm('Sign out of order history on this device? Your orders stay safely saved in the database and can be restored anytime using your Recovery Code.')) return;
      try {
        localStorage.removeItem(RECENT_ORDERS_KEY);
      } catch {
        // Ignore storage errors
      }
      setHistoryToken('');
      setSavedRecoveryCode('');
      renderMyOrdersList([]);
      renderRecentOrdersBar();
      showToast('Signed out of order history on this device');
    });
  }

  sendWhatsappBtn.addEventListener('click', () => {
    if (!getResolvedBag().length) return;
    const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(buildOrderMessage())}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  copyOrderBtn.addEventListener('click', async () => {
    if (!getResolvedBag().length) return;
    try {
      await navigator.clipboard.writeText(buildOrderMessage());
      showToast('Order summary copied!');
    } catch {
      showToast('Could not copy automatically — use WhatsApp.');
    }
  });

  clearBagBtn.addEventListener('click', () => {
    bag = [];
    checkoutRequestId = null;
    checkoutRequestSecret = null;
    saveBag();
    updateBagUI(false);
    renderMenu();
    showToast('Order bag cleared');
  });

  // Custom Cake Inquiry Form -> WhatsApp (unchanged working feature)
  function getLocalTodayISO() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  if (cakeDateInput) {
    cakeDateInput.min = getLocalTodayISO();
    cakeDateInput.addEventListener('input', () => cakeDateInput.setCustomValidity(''));
  }

  cakeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (cakeDateInput) {
      const todayLocal = getLocalTodayISO();
      cakeDateInput.min = todayLocal;
      if (cakeDateInput.value && cakeDateInput.value < todayLocal) {
        cakeDateInput.setCustomValidity('Please choose today or a future date.');
        cakeDateInput.reportValidity();
        return;
      }
      cakeDateInput.setCustomValidity('');
    }
    if (!cakeForm.reportValidity()) return;

    const occasion = document.getElementById('cakeOccasion').value;
    const flavour = document.getElementById('cakeFlavour').value;
    const weight = document.getElementById('cakeWeight').value;
    const dateVal = document.getElementById('cakeDate').value;
    const cakeMsg = document.getElementById('cakeMessage').value.trim();
    const notes = document.getElementById('cakeNotes').value.trim();

    const lines = [
      'Hi Mahaveer Cake & Cafe Hub!',
      'I would like to inquire about a *Custom Celebration Cake*:',
      '',
      `• *Occasion:* ${occasion}`,
      `• *Flavour:* ${flavour}`,
      `• *Weight:* ${weight}`,
      dateVal ? `• *Needed By:* ${dateVal}` : null,
      cakeMsg ? `• *Message on Cake:* "${cakeMsg}"` : null,
      notes ? `• *Design Notes:* ${notes}` : null,
      '',
      'Please share design suggestions and pricing. Thank you!',
    ].filter(Boolean);

    const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    showToast('Opening custom cake request on WhatsApp');
  });

  // Mobile Menu Drawer
  function toggleMobileNav(open) {
    mobileNav.hidden = !open;
    mobileMenuBtn.setAttribute('aria-expanded', String(open));
    document.body.style.overflow = open ? 'hidden' : '';
  }

  mobileMenuBtn.addEventListener('click', () => toggleMobileNav(true));
  closeMobileNav.addEventListener('click', () => toggleMobileNav(false));
  mobileNav.addEventListener('click', (e) => {
    if (e.target === mobileNav || e.target.closest('a')) toggleMobileNav(false);
  });

  // Sticky Header elevation
  const handleScroll = () => {
    siteHeader.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  window.addEventListener('scroll', handleScroll, { passive: true });
  handleScroll();

  // Map Card Actions
  const copyAddressBtn = document.getElementById('copyAddressBtn');
  const loadLiveMapBtn = document.getElementById('loadLiveMapBtn');
  const mapContainer = document.getElementById('mapContainer');

  if (copyAddressBtn) {
    copyAddressBtn.addEventListener('click', async () => {
      const addr = 'Mahaveer Cake & Cafe Hub, Shop No 55, Baunsalundi, Bhanjanagar, Odisha 761133';
      try {
        await navigator.clipboard.writeText(addr);
        showToast('Address copied to clipboard');
      } catch {
        showToast('Shop No 55, Baunsalundi, Bhanjanagar');
      }
    });
  }

  if (loadLiveMapBtn && mapContainer) {
    loadLiveMapBtn.addEventListener('click', () => {
      mapContainer.innerHTML = `<iframe
        title="Google Map — Mahaveer Cake & Cafe Hub, Shop No 55, Baunsalundi, Bhanjanagar, Odisha 761133"
        src="https://maps.google.com/maps?q=Mahaveer%20Cake%20and%20Cafe%20Hub%20Baunsalundi%20Bhanjanagar%20Odisha%20761133&t=&z=15&ie=UTF8&iwloc=&output=embed"
        loading="eager"
        referrerpolicy="no-referrer-when-downgrade"
      ></iframe>`;
    });
  }

  // Reveal Animations
  const revealEls = document.querySelectorAll('.reveal');
  const revealInView = () => {
    const vh = window.innerHeight || document.documentElement.clientHeight;
    revealEls.forEach((el) => {
      if (el.getBoundingClientRect().top < vh + 80) el.classList.add('is-visible');
    });
  };
  if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.02, rootMargin: '0px 0px 40px 0px' }
    );
    revealEls.forEach((el) => observer.observe(el));
    revealInView();
    window.addEventListener('scroll', revealInView, { passive: true });
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }

  // Graceful fallback for local images
  function applyImagePlaceholder(img) {
    if (!img || img.dataset.placeholderApplied === '1') return;
    img.dataset.placeholderApplied = '1';
    const src = img.getAttribute('src') || '';
    if (img.classList.contains('hero__img')) {
      img.style.display = 'none';
      return;
    }
    const isDark = Boolean(img.closest('.combo-card'));
    const placeholder = document.createElement('div');
    placeholder.className = `img-placeholder${isDark ? ' img-placeholder--dark' : ''}`;
    placeholder.setAttribute('role', 'img');
    placeholder.setAttribute('aria-label', img.alt || 'Image coming soon');
    placeholder.innerHTML = `
      <svg class="img-placeholder__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="8.5" cy="10" r="1.5" />
        <path d="m21 15-4.5-4.5L7 19" />
      </svg>
      <span class="img-placeholder__label">Photo coming soon</span>
      <code class="img-placeholder__path">${escapeHtml(src)}</code>
    `;
    img.replaceWith(placeholder);
  }
  document.querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => applyImagePlaceholder(img));
    if (img.complete && img.naturalWidth === 0) applyImagePlaceholder(img);
  });

  // Boot: load live menu & settings from Supabase + handle ?history= recovery link
  renderFreebieOptions();
  try {
    const bootParams = new URLSearchParams(window.location.search);
    const incomingHistory = (bootParams.get('history') || '').trim();
    if (incomingHistory.length >= 32 && incomingHistory.length <= 128 && /^[A-Za-z0-9_-]+$/.test(incomingHistory)) {
      setHistoryToken(incomingHistory);
      bootParams.delete('history');
      const cleanedSearch = bootParams.toString();
      const nextUrl = window.location.pathname + (cleanedSearch ? `?${cleanedSearch}` : '') + window.location.hash;
      window.history.replaceState({}, '', nextUrl);
      setTimeout(() => openMyOrders(), 120);
    }
  } catch {
    // Ignore URL errors
  }
  renderRecentOrdersBar();
  updateBagUI(false);
  loadCatalog();
})();
