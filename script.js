/* ==========================================================================
   Mahaveer Cake & Cafe Hub — Interactive Menu, Order Bag & WhatsApp Flow
   Shop No 55, Baunsalundi, Bhanjanagar, Odisha 761133 · +91 77355 66669
   ========================================================================== */

(() => {
  'use strict';

  const WHATSAPP_NUMBER = '917735566669';
  const FREE_TREAT_THRESHOLD = 999;
  const STORAGE_KEY = 'mahaveer_cafe_bag_v1';

  const CATEGORIES = [
    { id: 'All', label: 'All Items' },
    { id: 'Pizza', label: 'Pizza' },
    { id: 'Burger', label: 'Burgers' },
    { id: 'Sandwich', label: 'Sandwiches' },
    { id: 'Pasta & Bread', label: 'Pasta & Bread' },
    { id: 'Dessert', label: 'Desserts' },
    { id: 'Coffee', label: 'Coffee' },
    { id: 'Drinks', label: 'Mocktails & Shakes' },
    { id: 'Fresh Juice', label: 'Fresh Juice' },
    { id: 'Ice-Cream', label: 'Ice-Cream' },
    { id: 'Cookies', label: 'Cookies' },
    { id: 'Combos', label: 'Combos' },
  ];

  // Complete menu transcribed directly from Mahaveer Cake & Cafe Hub menu cards
  const MENU_ITEMS = [
    // Pizzas (S / M / L)
    {
      id: 'pizza-margherita',
      name: 'Margherita Pizza',
      category: 'Pizza',
      diet: 'veg',
      desc: 'Classic tomato basil sauce topped with generous melted mozzarella cheese.',
      sizes: [
        { label: 'S', price: 100 },
        { label: 'M', price: 190 },
        { label: 'L', price: 290 },
      ],
    },
    {
      id: 'pizza-paneer',
      name: 'Paneer Pizza',
      category: 'Pizza',
      diet: 'veg',
      badge: 'Bestseller',
      desc: 'Spiced soft paneer cubes, crunchy capsicum, onion & bubbling cheese.',
      sizes: [
        { label: 'S', price: 150 },
        { label: 'M', price: 270 },
        { label: 'L', price: 400 },
      ],
    },
    {
      id: 'pizza-mushroom',
      name: 'Mushroom Pizza',
      category: 'Pizza',
      diet: 'veg',
      desc: 'Savory sautéed mushrooms, herbs, olives & golden mozzarella.',
      sizes: [
        { label: 'S', price: 150 },
        { label: 'M', price: 270 },
        { label: 'L', price: 400 },
      ],
    },
    {
      id: 'pizza-veg-spl',
      name: 'Veg. Special Pizza',
      category: 'Pizza',
      diet: 'veg',
      badge: 'Chef Special',
      desc: 'Loaded house-special garden veggies, paneer, corn, mushroom & extra cheese.',
      sizes: [
        { label: 'S', price: 200 },
        { label: 'M', price: 370 },
        { label: 'L', price: 540 },
      ],
    },
    {
      id: 'pizza-chicken',
      name: 'Chicken Pizza',
      category: 'Pizza',
      diet: 'nonveg',
      badge: 'Popular',
      desc: 'Juicy seasoned chicken chunks, crisp veggies & rich baked mozzarella.',
      sizes: [
        { label: 'S', price: 200 },
        { label: 'M', price: 390 },
        { label: 'L', price: 590 },
      ],
    },

    // Burgers (+ Extra Cheese ₹10)
    {
      id: 'burger-veg',
      name: 'Veg Burger',
      category: 'Burger',
      diet: 'veg',
      price: 50,
      extraCheese: 10,
      desc: 'Crispy golden veg patty with fresh lettuce, onion & creamy house sauce.',
    },
    {
      id: 'burger-paneer',
      name: 'Paneer Burger',
      category: 'Burger',
      diet: 'veg',
      price: 60,
      extraCheese: 10,
      badge: 'Popular',
      desc: 'Crisp spiced paneer fillet layered in a toasted soft cafe bun.',
    },
    {
      id: 'burger-mushroom',
      name: 'Mushroom Burger',
      category: 'Burger',
      diet: 'veg',
      price: 60,
      extraCheese: 10,
      desc: 'Herb-seasoned mushroom filling with tangy sauce & crisp veggies.',
    },
    {
      id: 'burger-pizza',
      name: 'Burger Pizza',
      category: 'Burger',
      diet: 'veg',
      price: 70,
      extraCheese: 10,
      badge: 'Fusion Hit',
      desc: 'Oven-baked bun stuffed with pizza sauce, veggies, herbs & gooey cheese.',
    },
    {
      id: 'burger-chicken',
      name: 'Chicken Burger',
      category: 'Burger',
      diet: 'nonveg',
      price: 80,
      extraCheese: 10,
      badge: 'Bestseller',
      desc: 'Tender crispy chicken patty topped with slaw, mayo & toasted bun.',
    },

    // Sandwiches (+ Extra Cheese ₹10)
    {
      id: 'sandwich-veg',
      name: 'Veg Sandwich',
      category: 'Sandwich',
      diet: 'veg',
      price: 50,
      extraCheese: 10,
      desc: 'Toasted cafe sandwich packed with fresh garden veggies & green chutney.',
    },
    {
      id: 'sandwich-paneer',
      name: 'Paneer Sandwich',
      category: 'Sandwich',
      diet: 'veg',
      price: 70,
      extraCheese: 10,
      desc: 'Grilled bread layered with masala paneer, capsicum & spiced mayo.',
    },
    {
      id: 'sandwich-chicken',
      name: 'Chicken Sandwich',
      category: 'Sandwich',
      diet: 'nonveg',
      price: 80,
      extraCheese: 10,
      desc: 'Hearty toasted sandwich stuffed with shredded herb-spiced chicken.',
    },

    // Pasta & Bread
    {
      id: 'puff-paneer-mushroom',
      name: 'Paneer / Mushroom Puff',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 40,
      desc: 'Flaky warm baked pastry stuffed with spiced paneer or mushroom filling.',
    },
    {
      id: 'puff-chicken',
      name: 'Chicken Puff',
      category: 'Pasta & Bread',
      diet: 'nonveg',
      price: 50,
      desc: 'Golden crisp puff pastry filled with peppered savoury chicken.',
    },
    {
      id: 'hotdog-paneer',
      name: 'Paneer Hot Dog',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 60,
      desc: 'Soft baked roll loaded with grilled paneer, onion & zesty sauces.',
    },
    {
      id: 'hotdog-chicken',
      name: 'Chicken Hot Dog',
      category: 'Pasta & Bread',
      diet: 'nonveg',
      price: 70,
      desc: 'Warm glazed bun filled with juicy chicken sausage & signature drizzle.',
    },
    {
      id: 'wrap-paneer',
      name: 'Paneer Wrap',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 80,
      desc: 'Griddled tortilla rolled with tandoori-style paneer, salad & creamy dip.',
    },
    {
      id: 'wrap-chicken',
      name: 'Chicken Wrap',
      category: 'Pasta & Bread',
      diet: 'nonveg',
      price: 90,
      desc: 'Toasted wrap packed with juicy seasoned chicken & crunchy veggies.',
    },
    {
      id: 'bread-cheese-garlic',
      name: 'Cheese Garlic Bread',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 70,
      badge: 'Favourite',
      desc: 'Warm garlicky buttered bread finished with melted oregano mozzarella.',
    },
    {
      id: 'bread-stuffed-garlic',
      name: 'Stuffed Garlic Bread',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 90,
      desc: 'Golden baked garlic bread stuffed with sweet corn, veggies & gooey cheese.',
    },
    {
      id: 'bread-toast',
      name: 'Bread Toast',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 40,
      desc: 'Crisp cafe-style buttered toast — light companion for hot coffee.',
    },
    {
      id: 'bread-zingy-parcel',
      name: 'Zingy Parcel',
      category: 'Pasta & Bread',
      diet: 'veg',
      price: 100,
      badge: 'Must Try',
      desc: 'Baked spiced bread parcel bursting with tangy harissa-style sauce & paneer.',
    },
    {
      id: 'pasta-white-red',
      name: 'Pasta',
      category: 'Pasta & Bread',
      diet: 'veg',
      desc: 'Creamy Alfredo white sauce or tangy herb-tomato red sauce with veggies.',
      sizes: [
        { label: 'White Sauce', price: 100 },
        { label: 'Red Sauce', price: 100 },
      ],
    },

    // Desserts
    {
      id: 'dessert-chocolava',
      name: 'Choco Lava',
      category: 'Dessert',
      diet: 'veg',
      price: 80,
      badge: 'Bestseller',
      desc: 'Warm chocolate cake with a rich, molten dark chocolate centre.',
    },
    {
      id: 'dessert-brownie',
      name: 'Choco Brownie',
      category: 'Dessert',
      diet: 'veg',
      price: 50,
      desc: 'Dense, fudgy baked cocoa brownie with a delicate crackled top.',
    },
    {
      id: 'dessert-fruit-custard',
      name: 'Fruit Custard',
      category: 'Dessert',
      diet: 'veg',
      price: 40,
      desc: 'Chilled velvety vanilla custard folded with fresh seasonal fruits.',
    },

    // Coffee
    {
      id: 'coffee-filter',
      name: 'Filter Coffee',
      category: 'Coffee',
      diet: 'veg',
      price: 15,
      desc: 'Strong, aromatic traditional hot filter brew — classic daily pick-me-up.',
    },
    {
      id: 'coffee-latte-hot',
      name: 'Latte Coffee (Hot)',
      category: 'Coffee',
      diet: 'veg',
      price: 30,
      desc: 'Smooth espresso gently balanced with steamed frothy milk.',
    },
    {
      id: 'coffee-cappuccino-hot',
      name: 'Cappuccino (Hot)',
      category: 'Coffee',
      diet: 'veg',
      price: 30,
      desc: 'Rich roasted espresso crowned with thick, velvety milk foam.',
    },
    {
      id: 'coffee-cappuccino-cold',
      name: 'Cappuccino (Cold)',
      category: 'Coffee',
      diet: 'veg',
      price: 50,
      badge: 'Popular',
      desc: 'Chilled frothy espresso blended icy smooth with cocoa dusting.',
    },

    // Drinks (Mocktails & Shakes)
    {
      id: 'drink-virgin-mocktail',
      name: 'Virgin Mocktail',
      category: 'Drinks',
      diet: 'veg',
      price: 50,
      desc: 'Sparkling mint, lime & chilled citrus refresher.',
    },
    {
      id: 'drink-blue-lagoon',
      name: 'Blue Lagoon Mocktail',
      category: 'Drinks',
      diet: 'veg',
      price: 50,
      badge: 'Refreshing',
      desc: 'Zesty electric-blue curacao citrus cooler over crushed ice.',
    },
    {
      id: 'drink-green-apple',
      name: 'Green Apple Mocktail',
      category: 'Drinks',
      diet: 'veg',
      price: 50,
      desc: 'Crisp tart green apple fizz finished with mint leaves.',
    },
    {
      id: 'drink-watermelon',
      name: 'Watermelon Mocktail',
      category: 'Drinks',
      diet: 'veg',
      price: 50,
      desc: 'Sweet, cooling watermelon refresher with a splash of lime.',
    },
    {
      id: 'drink-oreo-shake',
      name: 'Oreo Shake',
      category: 'Drinks',
      diet: 'veg',
      price: 70,
      badge: 'Favourite',
      desc: 'Thick creamy milkshake blended with crushed Oreo cookies.',
    },
    {
      id: 'drink-cold-coffee-shake',
      name: 'Cold Coffee Shake',
      category: 'Drinks',
      diet: 'veg',
      price: 70,
      desc: 'Indulgent chilled coffee shake blended thick with rich cream.',
    },
    {
      id: 'drink-chocolate-shake',
      name: 'Chocolate Shake',
      category: 'Drinks',
      diet: 'veg',
      price: 70,
      desc: 'Velvety dark cocoa shake topped with luscious chocolate swirl.',
    },
    {
      id: 'drink-strawberry-shake',
      name: 'Strawberry Shake',
      category: 'Drinks',
      diet: 'veg',
      price: 70,
      desc: 'Sweet, creamy strawberry milkshake blended chilled to order.',
    },
    {
      id: 'drink-black-currant-shake',
      name: 'Black Currant Shake',
      category: 'Drinks',
      diet: 'veg',
      price: 70,
      desc: 'Rich berry-forward thick shake with luscious black currant notes.',
    },

    // Fresh Juice
    { id: 'juice-apple', name: 'Apple Juice', category: 'Fresh Juice', diet: 'veg', price: 40, desc: 'Freshly pressed crisp apple juice served chilled.' },
    { id: 'juice-grape', name: 'Grape Juice', category: 'Fresh Juice', diet: 'veg', price: 40, desc: 'Naturally sweet dark grape refresher.' },
    { id: 'juice-mosambi', name: 'Mosambi Juice', category: 'Fresh Juice', diet: 'veg', price: 40, desc: 'Pure sweet lime juice bursting with fresh citrus.' },
    { id: 'juice-mango', name: 'Mango Juice', category: 'Fresh Juice', diet: 'veg', price: 40, desc: 'Smooth, sunny mango pulp juice served cool.' },
    { id: 'juice-anar', name: 'Anar (Pomegranate) Juice', category: 'Fresh Juice', diet: 'veg', price: 50, desc: 'Freshly extracted ruby pomegranate juice.' },
    { id: 'juice-banana', name: 'Banana Shake / Juice', category: 'Fresh Juice', diet: 'veg', price: 50, desc: 'Wholesome, naturally energizing chilled banana blend.' },

    // Ice-Cream
    { id: 'ice-vanilla', name: 'Vanilla Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 50, desc: 'Classic creamy vanilla scoop.' },
    { id: 'ice-strawberry', name: 'Strawberry Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 50, desc: 'Light, fruity & smooth strawberry scoop.' },
    { id: 'ice-pineapple', name: 'Pineapple Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 50, desc: 'Tropical tangy-sweet pineapple cream.' },
    { id: 'ice-mango', name: 'Mango Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 60, desc: 'Rich, velvety ripe mango scoop.' },
    { id: 'ice-butterscotch', name: 'Butterscotch Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 60, desc: 'Creamy caramel scoop loaded with golden praline crunch.' },
    { id: 'ice-coffee-walnut', name: 'Coffee Walnut Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 70, badge: 'Chef Pick', desc: 'Aromatic roasted coffee cream studded with crunchy walnuts.' },
    { id: 'ice-chocolate', name: 'Chocolate Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 70, desc: 'Deep, decadent chocolate scoop.' },
    { id: 'ice-blueberry', name: 'Blueberry Ice-Cream', category: 'Ice-Cream', diet: 'veg', price: 70, desc: 'Swirled berry cream with sweet-tart blueberry ripple.' },

    // Cookies
    { id: 'cookie-coconut', name: 'Coconut Cookies', category: 'Cookies', diet: 'veg', price: 70, desc: 'Crisp, buttery bakery-baked golden coconut biscuits.' },
    { id: 'cookie-choco-chips', name: 'Choco Chips Cookies', category: 'Cookies', diet: 'veg', price: 90, badge: 'Bestseller', desc: 'Crunchy cafe cookies studded generously with chocolate chips.' },
    { id: 'cookie-ragi-jaggery', name: 'Ragi Jaggery Cookies', category: 'Cookies', diet: 'veg', price: 110, badge: 'Healthy Bake', desc: 'Wholesome millet cookies naturally sweetened with rich jaggery.' },

    // Combos
    {
      id: 'combo-veg',
      name: 'Veg Feast Combo',
      category: 'Combos',
      diet: 'veg',
      price: 499,
      badge: 'Save Big',
      desc: '1 Large Veg Pizza + 2 Veg Burgers + 2 Chilled Cokes.',
    },
    {
      id: 'combo-nonveg',
      name: 'Non-Veg Feast Combo',
      category: 'Combos',
      diet: 'nonveg',
      price: 749,
      badge: 'Crowd Favourite',
      desc: '1 Large Chicken Pizza + 2 Chicken Burgers + 2 Chilled Cokes.',
    },
  ];

  // App State
  let activeCategory = 'All';
  let activeDiet = 'all';
  let searchQuery = '';
  let fulfillmentMode = 'Dine-In';
  let toastTimer = null;

  // Per-card UI selections (selected size index & extra cheese checkbox)
  const cardSelections = new Map();

  // Cart items array: [{ key, id, name, variant, unitPrice, qty }]
  let bag = loadBag();

  function loadBag() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveBag() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bag));
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  }

  function formatINR(amount) {
    return `₹${Number(amount).toLocaleString('en-IN')}`;
  }

  function getSelection(item) {
    if (!cardSelections.has(item.id)) {
      cardSelections.set(item.id, {
        sizeIdx: item.category === 'Pizza' ? 1 : 0, // Default pizzas to Medium (M)
        extraCheese: false,
      });
    }
    return cardSelections.get(item.id);
  }

  function getItemVariantInfo(item) {
    const sel = getSelection(item);
    let label = '';
    let price = item.price || 0;

    if (item.sizes && item.sizes.length) {
      const chosen = item.sizes[sel.sizeIdx] || item.sizes[0];
      label = chosen.label;
      price = chosen.price;
    }

    if (item.extraCheese && sel.extraCheese) {
      label = label ? `${label} · Extra Cheese` : 'Extra Cheese';
      price += item.extraCheese;
    }

    const key = `${item.id}::${label || 'std'}`;
    return { key, label, price };
  }

  function getItemQty(key) {
    const found = bag.find((entry) => entry.key === key);
    return found ? found.qty : 0;
  }

  function addToBag(item, overrideVariant = null) {
    const info = overrideVariant || getItemVariantInfo(item);
    const existing = bag.find((entry) => entry.key === info.key);

    if (existing) {
      existing.qty += 1;
    } else {
      bag.push({
        key: info.key,
        id: item.id,
        name: item.name,
        variant: info.label,
        unitPrice: info.price,
        qty: 1,
      });
    }

    saveBag();
    updateBagUI(true);
    renderMenu({ popStepperKey: info.key });
    showToast(`Added ${item.name}${info.label ? ` (${info.label})` : ''}`);
  }

  function updateQty(key, delta) {
    const idx = bag.findIndex((entry) => entry.key === key);
    if (idx === -1) return;
    bag[idx].qty += delta;
    if (bag[idx].qty <= 0) {
      bag.splice(idx, 1);
    }
    saveBag();
    updateBagUI(false);
    renderMenu();
  }

  // DOM References
  const siteHeader = document.getElementById('siteHeader');
  const categoryTabs = document.getElementById('categoryTabs');
  const menuGrid = document.getElementById('menuGrid');
  const menuCountLabel = document.getElementById('menuCountLabel');
  const menuSearch = document.getElementById('menuSearch');
  const clearSearch = document.getElementById('clearSearch');
  const dietButtons = document.querySelectorAll('.diet-pill');

  const bagDialog = document.getElementById('bagDialog');
  const openBagBtn = document.getElementById('openBagBtn');
  const closeBagBtn = document.getElementById('closeBagBtn');
  const bagCountEl = document.getElementById('bagCount');
  const bagItemsEl = document.getElementById('bagItems');
  const bagFooterEl = document.getElementById('bagFooter');
  const bagSubtotalEl = document.getElementById('bagSubtotal');
  const perkProgressEl = document.getElementById('perkProgress');
  const perkTextEl = document.getElementById('perkText');
  const perkFillEl = document.getElementById('perkFill');
  const freebiePickerEl = document.getElementById('freebiePicker');
  const orderNoteEl = document.getElementById('orderNote');
  const sendWhatsappBtn = document.getElementById('sendWhatsappOrder');
  const copyOrderBtn = document.getElementById('copyOrderBtn');
  const clearBagBtn = document.getElementById('clearBagBtn');
  const fulfillmentButtons = document.querySelectorAll('.fulfillment-btn');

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

  // Toast helper
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  // Render Category Tabs
  function renderCategoryTabs() {
    categoryTabs.innerHTML = CATEGORIES.map((cat) => {
      const isActive = cat.id === activeCategory;
      return `<button
        type="button"
        class="cat-tab${isActive ? ' is-active' : ''}"
        role="tab"
        aria-selected="${isActive}"
        data-cat="${cat.id}"
      >${cat.label}</button>`;
    }).join('');
  }

  // Filter Menu
  function getFilteredItems() {
    const q = searchQuery.trim().toLowerCase();
    return MENU_ITEMS.filter((item) => {
      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      if (activeDiet !== 'all' && item.diet !== activeDiet) return false;
      if (q) {
        const haystack = `${item.name} ${item.category} ${item.desc || ''}`.toLowerCase();
        return haystack.includes(q);
      }
      return true;
    });
  }

  // Render Menu Cards
  function renderMenu({ animate = false, pulsePriceId = null, popStepperKey = null } = {}) {
    const filtered = getFilteredItems();

    const totalText =
      activeCategory === 'All' && activeDiet === 'all' && !searchQuery.trim()
        ? `Showing all ${filtered.length} menu items`
        : `Showing ${filtered.length} item${filtered.length === 1 ? '' : 's'}${
            activeCategory !== 'All' ? ` in ${activeCategory}` : ''
          }`;
    menuCountLabel.textContent = totalText;

    if (!filtered.length) {
      menuGrid.innerHTML = `
        <div class="menu-empty">
          <h3>No dishes match your filter</h3>
          <p>Try clearing your search or switching back to all categories.</p>
          <button type="button" class="btn btn--outline" id="resetFiltersBtn">Show Full Menu</button>
        </div>
      `;
      const resetBtn = document.getElementById('resetFiltersBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          activeCategory = 'All';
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

    menuGrid.innerHTML = filtered
      .map((item, idx) => {
        const sel = getSelection(item);
        const variantInfo = getItemVariantInfo(item);
        const qty = getItemQty(variantInfo.key);
        const fssaiClass = item.diet === 'nonveg' ? 'fssai-mark--nonveg' : 'fssai-mark--veg';
        const dietLabel = item.diet === 'nonveg' ? 'Non-Vegetarian' : 'Vegetarian';
        const stagger = Math.min(idx, 10);
        const enterClass = animate ? ' is-entering' : '';
        const priceClass = pulsePriceId === item.id ? ' is-updated' : '';
        const stepperPopClass = popStepperKey === variantInfo.key ? ' is-pop-in' : '';

        const sizeMarkup = item.sizes
          ? `<div class="menu-options" role="group" aria-label="Choose option for ${item.name}">
              ${item.sizes
                .map(
                  (s, sIdx) => `<button
                    type="button"
                    class="variant-btn${sel.sizeIdx === sIdx ? ' is-active' : ''}"
                    data-size-item="${item.id}"
                    data-size-idx="${sIdx}"
                  >${s.label} &middot; ${formatINR(s.price)}</button>`
                )
                .join('')}
            </div>`
          : '';

        const cheeseMarkup = item.extraCheese
          ? `<div class="menu-options">
              <label class="cheese-toggle">
                <input
                  type="checkbox"
                  data-cheese-item="${item.id}"
                  ${sel.extraCheese ? 'checked' : ''}
                />
                <span>+ Extra Cheese (${formatINR(item.extraCheese)})</span>
              </label>
            </div>`
          : '';

        const actionMarkup =
          qty > 0
            ? `<div class="qty-stepper${stepperPopClass}" aria-label="Quantity for ${item.name}">
                <button type="button" data-dec-key="${variantInfo.key}" aria-label="Decrease quantity">&minus;</button>
                <span>${qty}</span>
                <button type="button" data-inc-key="${variantInfo.key}" aria-label="Increase quantity">+</button>
              </div>`
            : `<button type="button" class="add-btn" data-add-item="${item.id}">+ Add</button>`;

        return `<article class="menu-card${enterClass}" style="--stagger: ${stagger}" data-item-id="${item.id}">
          <div>
            <div class="menu-card__top">
              <div class="menu-card__title-wrap">
                <div class="menu-card__meta-line">
                  <span class="fssai-mark ${fssaiClass}" title="${dietLabel}" aria-label="${dietLabel}"></span>
                  <span>${item.category}</span>
                </div>
                <h3 class="menu-card__name">${item.name}</h3>
              </div>
              ${item.badge ? `<span class="menu-card__badge">${item.badge}</span>` : ''}
            </div>
            ${item.desc ? `<p class="menu-card__desc">${item.desc}</p>` : ''}
          </div>
          <div>
            ${sizeMarkup}
            ${cheeseMarkup}
            <div class="menu-card__foot" style="margin-top: ${sizeMarkup || cheeseMarkup ? '12px' : '0'};">
              <span class="menu-price${priceClass}">${formatINR(variantInfo.price)}</span>
              ${actionMarkup}
            </div>
          </div>
        </article>`;
      })
      .join('');
  }

  // Update Order Bag UI
  function updateBagUI(popBadge) {
    const totalCount = bag.reduce((sum, item) => sum + item.qty, 0);
    const subtotal = bag.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);

    bagCountEl.textContent = String(totalCount);
    if (popBadge) {
      bagCountEl.classList.remove('is-pop');
      void bagCountEl.offsetWidth;
      bagCountEl.classList.add('is-pop');
    }

    // Mobile floating bar
    if (totalCount > 0) {
      floatingBar.hidden = false;
      floatingCount.textContent = `${totalCount} item${totalCount === 1 ? '' : 's'}`;
      floatingTotal.textContent = formatINR(subtotal);
    } else {
      floatingBar.hidden = true;
    }

    // Free treat progress bar (₹999 threshold from menu card)
    const remaining = Math.max(0, FREE_TREAT_THRESHOLD - subtotal);
    const progressPct = Math.min(100, (subtotal / FREE_TREAT_THRESHOLD) * 100);
    perkFillEl.style.width = `${progressPct}%`;

    if (subtotal >= FREE_TREAT_THRESHOLD && totalCount > 0) {
      perkProgressEl.classList.add('is-unlocked');
      perkTextEl.innerHTML = `<strong>Unlocked!</strong> You earned a FREE Cold Cappuccino or Choco Lava.`;
      freebiePickerEl.hidden = false;
    } else {
      perkProgressEl.classList.remove('is-unlocked');
      perkTextEl.innerHTML = `Add <strong>${formatINR(remaining)}</strong> more for a FREE Cold Cappuccino or Choco Lava!`;
      freebiePickerEl.hidden = true;
    }

    // Drawer item list
    if (!bag.length) {
      bagItemsEl.innerHTML = `
        <div class="bag-empty">
          <p class="bag-empty__title">Your bag is empty</p>
          <p class="bag-empty__text">Add pizzas, burgers, shakes, or a value combo from the menu to get started.</p>
        </div>
      `;
      bagFooterEl.hidden = true;
      return;
    }

    bagFooterEl.hidden = false;
    bagSubtotalEl.textContent = formatINR(subtotal);

    bagItemsEl.innerHTML = bag
      .map(
        (entry) => `<div class="bag-item">
          <div class="bag-item__info">
            <h3 class="bag-item__name">${entry.name}</h3>
            <div class="bag-item__meta">${entry.variant ? `${entry.variant} · ` : ''}${formatINR(entry.unitPrice)} each</div>
          </div>
          <div class="bag-item__right">
            <span class="bag-item__price">${formatINR(entry.unitPrice * entry.qty)}</span>
            <div class="qty-stepper" aria-label="Adjust quantity for ${entry.name}">
              <button type="button" data-bag-dec="${entry.key}" aria-label="Decrease quantity">&minus;</button>
              <span>${entry.qty}</span>
              <button type="button" data-bag-inc="${entry.key}" aria-label="Increase quantity">+</button>
            </div>
          </div>
        </div>`
      )
      .join('');
  }

  // Compose WhatsApp order text
  function buildOrderMessage() {
    const subtotal = bag.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
    const lines = [
      'Hi Mahaveer Cake & Cafe Hub!',
      `I would like to place a *${fulfillmentMode}* order:`,
      '',
    ];

    bag.forEach((entry, idx) => {
      const variantTxt = entry.variant ? ` (${entry.variant})` : '';
      lines.push(
        `${idx + 1}. ${entry.name}${variantTxt} x ${entry.qty} = ${formatINR(entry.unitPrice * entry.qty)}`
      );
    });

    if (subtotal >= FREE_TREAT_THRESHOLD) {
      const selectedFreebie =
        document.querySelector('input[name="freebie"]:checked')?.value || 'Free Cold Cappuccino';
      lines.push(`*Complimentary Perk (Bill ₹999+):* ${selectedFreebie}`);
    }

    lines.push('');
    lines.push(`*Estimated Total:* ${formatINR(subtotal)}`);

    const note = orderNoteEl.value.trim();
    if (note) {
      lines.push(`*Note:* ${note}`);
    }

    lines.push('');
    lines.push('Please confirm availability and time. Thank you!');
    return lines.join('\n');
  }

  // Dialog Open / Close helpers
  function openBag() {
    if (typeof bagDialog.showModal === 'function') {
      bagDialog.showModal();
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

  // Event Delegation: Category Tabs
  categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    renderCategoryTabs();
    renderMenu({ animate: true });
    btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });

  // Event Delegation: Jump links from highlight cards
  document.querySelectorAll('[data-jump-cat]').forEach((link) => {
    link.addEventListener('click', () => {
      activeCategory = link.dataset.jumpCat;
      renderCategoryTabs();
      renderMenu({ animate: true });
    });
  });

  // Event Delegation: Combo cards
  document.querySelectorAll('[data-add-combo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const comboId = btn.dataset.addCombo;
      const item = MENU_ITEMS.find((m) => m.id === comboId);
      if (item) {
        addToBag(item);
        openBag();
      }
    });
  });

  // Diet Filter Pills
  dietButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeDiet = btn.dataset.diet;
      dietButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
      renderMenu({ animate: true });
    });
  });

  // Live Search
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

  // Event Delegation: Menu Grid interactions
  menuGrid.addEventListener('click', (e) => {
    const sizeBtn = e.target.closest('[data-size-item]');
    if (sizeBtn) {
      const item = MENU_ITEMS.find((m) => m.id === sizeBtn.dataset.sizeItem);
      if (!item) return;
      const sel = getSelection(item);
      sel.sizeIdx = Number(sizeBtn.dataset.sizeIdx);
      renderMenu({ pulsePriceId: item.id });
      return;
    }

    const addBtn = e.target.closest('[data-add-item]');
    if (addBtn) {
      const item = MENU_ITEMS.find((m) => m.id === addBtn.dataset.addItem);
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
    const item = MENU_ITEMS.find((m) => m.id === cheeseInput.dataset.cheeseItem);
    if (!item) return;
    const sel = getSelection(item);
    sel.extraCheese = cheeseInput.checked;
    renderMenu({ pulsePriceId: item.id });
  });

  // Drawer interactions
  openBagBtn.addEventListener('click', openBag);
  floatingOpenBag.addEventListener('click', openBag);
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

  fulfillmentButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      fulfillmentMode = btn.dataset.mode;
      fulfillmentButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  sendWhatsappBtn.addEventListener('click', () => {
    if (!bag.length) return;
    const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(buildOrderMessage())}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  copyOrderBtn.addEventListener('click', async () => {
    if (!bag.length) return;
    try {
      await navigator.clipboard.writeText(buildOrderMessage());
      showToast('Order summary copied!');
    } catch {
      showToast('Could not copy automatically — use WhatsApp.');
    }
  });

  clearBagBtn.addEventListener('click', () => {
    bag = [];
    saveBag();
    updateBagUI(false);
    renderMenu();
    showToast('Order bag cleared');
  });

  // Custom Cake Inquiry Form -> WhatsApp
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

  // Sticky Header elevation on scroll
  const handleScroll = () => {
    siteHeader.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  window.addEventListener('scroll', handleScroll, { passive: true });
  handleScroll();

  // Map Card Actions (Copy Address + On-demand Live Google Map)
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

  // Subtle Scroll Reveal Animation (also reveals anything already near/above viewport immediately)
  const revealEls = document.querySelectorAll('.reveal');
  const revealInView = () => {
    const vh = window.innerHeight || document.documentElement.clientHeight;
    revealEls.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < vh + 80) {
        el.classList.add('is-visible');
      }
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

  // Graceful fallback when a local assets/*.jpg file hasn't been added yet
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
      <code class="img-placeholder__path">${src}</code>
    `;
    img.replaceWith(placeholder);
  }

  document.querySelectorAll('img').forEach((img) => {
    img.addEventListener('error', () => applyImagePlaceholder(img));
    if (img.complete && img.naturalWidth === 0) {
      applyImagePlaceholder(img);
    }
  });

  // Initial Render
  renderCategoryTabs();
  renderMenu({ animate: true });
  updateBagUI(false);
})();
