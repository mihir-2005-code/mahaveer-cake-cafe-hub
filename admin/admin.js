/* ==========================================================================
   Mahaveer Cake & Cafe Hub — Admin Dashboard Controller
   Strict Supabase Auth + admin_users allowlist + admin-update-order Edge Fn
   ========================================================================== */

(() => {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const SUPABASE_URL = CONFIG.SUPABASE_URL || '';
  const SUPABASE_KEY = CONFIG.SUPABASE_PUBLISHABLE_KEY || '';

  const supabaseClient =
    window.supabase && SUPABASE_URL && SUPABASE_KEY
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
      : null;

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

  const PAYMENT_STATUS_LABELS = {
    unpaid: 'Unpaid',
    pending_verification: 'Awaiting Verification',
    paid: 'Paid',
  };

  const FILTER_STATUSES = [
    'all',
    'pending',
    'accepted',
    'preparing',
    'ready',
    'out_for_delivery',
    'completed',
    'rejected',
    'cancelled',
  ];

  // State
  let currentSession = null;
  let allOrders = [];
  let activeFilter = 'all';
  let searchText = '';
  let pendingAction = null;
  let toastTimer = null;

  // DOM
  const authScreen = document.getElementById('authScreen');
  const dashboardShell = document.getElementById('dashboardShell');
  const loginForm = document.getElementById('loginForm');
  const loginEmail = document.getElementById('loginEmail');
  const loginPassword = document.getElementById('loginPassword');
  const loginError = document.getElementById('loginError');
  const loginBtn = document.getElementById('loginBtn');

  const adminEmailLabel = document.getElementById('adminEmailLabel');
  const logoutBtn = document.getElementById('logoutBtn');
  const adminTabs = document.querySelectorAll('.admin-tab');
  const ordersPanel = document.getElementById('ordersPanel');
  const menuPanel = document.getElementById('menuPanel');

  const kpiTotal = document.getElementById('kpiTotal');
  const kpiPending = document.getElementById('kpiPending');
  const kpiAccepted = document.getElementById('kpiAccepted');
  const kpiCompleted = document.getElementById('kpiCompleted');
  const kpiToday = document.getElementById('kpiToday');
  const kpiCollected = document.getElementById('kpiCollected');
  const kpiUnpaid = document.getElementById('kpiUnpaid');

  const refreshOrdersBtn = document.getElementById('refreshOrdersBtn');
  const orderSearch = document.getElementById('orderSearch');
  const statusFilters = document.getElementById('statusFilters');
  const ordersError = document.getElementById('ordersError');
  const ordersList = document.getElementById('ordersList');

  const confirmDialog = document.getElementById('confirmDialog');
  const confirmTitle = document.getElementById('confirmTitle');
  const confirmMessage = document.getElementById('confirmMessage');
  const confirmNoteWrap = document.getElementById('confirmNoteWrap');
  const confirmNote = document.getElementById('confirmNote');
  const confirmCancelBtn = document.getElementById('confirmCancelBtn');
  const confirmOkBtn = document.getElementById('confirmOkBtn');
  const confirmForm = document.getElementById('confirmForm');
  const toastEl = document.getElementById('toast');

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

  function formatIST(iso) {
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
      return iso;
    }
  }

  function getISTDateKey(iso) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));
    } catch {
      return '';
    }
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  function showLoginView(errMessage = '') {
    authScreen.hidden = false;
    dashboardShell.hidden = true;
    if (errMessage) {
      loginError.textContent = errMessage;
      loginError.hidden = false;
    } else {
      loginError.hidden = true;
    }
  }

  function showDashboardView(user) {
    authScreen.hidden = true;
    dashboardShell.hidden = false;
    adminEmailLabel.textContent = user.email || 'Admin';
  }

  // Verify the signed-in user is explicitly listed in public.admin_users
  async function verifyAdminMembership(session) {
    if (!session?.user?.id) return false;
    const { data, error } = await supabaseClient
      .from('admin_users')
      .select('id')
      .eq('user_id', session.user.id)
      .maybeSingle();

    if (error || !data) return false;
    return true;
  }

  async function initSession(session) {
    if (!session) {
      currentSession = null;
      showLoginView();
      return;
    }

    const isAdmin = await verifyAdminMembership(session);
    if (!isAdmin) {
      await supabaseClient.auth.signOut();
      currentSession = null;
      showLoginView('Access denied: this account is not authorized as an administrator.');
      return;
    }

    currentSession = session;
    showDashboardView(session.user);
    renderFilterChips();
    await loadOrders();
  }

  async function loadOrders() {
    if (!currentSession) return;
    ordersError.hidden = true;
    refreshOrdersBtn.disabled = true;

    try {
      const { data: orders, error: ordErr } = await supabaseClient
        .from('orders')
        .select(
          'id, order_number, customer_name, customer_phone, delivery_address, fulfillment_type, special_instructions, subtotal, total_amount, free_treat_selected, payment_method, payment_status, order_status, created_at, updated_at, order_items(product_name, variant_label, extra_cheese, quantity, unit_price, subtotal)'
        )
        .order('created_at', { ascending: false })
        .limit(200);

      if (ordErr) throw ordErr;
      allOrders = Array.isArray(orders) ? orders : [];
      updateKPIs();
      renderOrders();
    } catch (err) {
      ordersError.textContent = err.message || 'Could not load orders.';
      ordersError.hidden = false;
    } finally {
      refreshOrdersBtn.disabled = false;
    }
  }

  function updateKPIs() {
    const todayKey = getISTDateKey(new Date().toISOString());
    const activeStatuses = new Set(['accepted', 'preparing', 'ready', 'out_for_delivery']);
    const revenueEligible = new Set(['accepted', 'preparing', 'ready', 'out_for_delivery', 'completed']);

    let pending = 0;
    let accepted = 0;
    let completed = 0;
    let today = 0;
    let collected = 0;
    let unpaid = 0;

    allOrders.forEach((o) => {
      if (o.order_status === 'pending') pending += 1;
      if (activeStatuses.has(o.order_status)) accepted += 1;
      if (o.order_status === 'completed') completed += 1;
      if (getISTDateKey(o.created_at) === todayKey) today += 1;

      if (revenueEligible.has(o.order_status)) {
        const amt = Number(o.total_amount || 0);
        if (o.payment_status === 'paid') collected += amt;
        else unpaid += amt;
      }
    });

    kpiTotal.textContent = String(allOrders.length);
    kpiPending.textContent = String(pending);
    kpiAccepted.textContent = String(accepted);
    kpiCompleted.textContent = String(completed);
    kpiToday.textContent = String(today);
    kpiCollected.textContent = formatINR(collected);
    kpiUnpaid.textContent = formatINR(unpaid);
  }

  function renderFilterChips() {
    statusFilters.innerHTML = FILTER_STATUSES.map((s) => {
      const label = s === 'all' ? 'All' : STATUS_LABELS[s] || s;
      const isActive = activeFilter === s;
      return `<button type="button" class="filter-chip${isActive ? ' is-active' : ''}" data-filter="${s}">${escapeHtml(label)}</button>`;
    }).join('');
  }

  function getActionButtons(order) {
    const buttons = [];
    switch (order.order_status) {
      case 'pending':
        buttons.push({ label: 'Accept Order', nextStatus: 'accepted', cls: 'act-btn--primary' });
        buttons.push({ label: 'Reject', nextStatus: 'rejected', cls: 'act-btn--danger' });
        buttons.push({ label: 'Cancel', nextStatus: 'cancelled', cls: 'act-btn--danger' });
        break;
      case 'accepted':
        buttons.push({ label: 'Mark Preparing', nextStatus: 'preparing', cls: 'act-btn--primary' });
        buttons.push({ label: 'Mark Ready', nextStatus: 'ready', cls: '' });
        buttons.push({ label: 'Cancel', nextStatus: 'cancelled', cls: 'act-btn--danger' });
        break;
      case 'preparing':
        buttons.push({ label: 'Mark Ready', nextStatus: 'ready', cls: 'act-btn--primary' });
        buttons.push({ label: 'Cancel', nextStatus: 'cancelled', cls: 'act-btn--danger' });
        break;
      case 'ready':
        if (order.fulfillment_type === 'delivery') {
          buttons.push({ label: 'Out for Delivery', nextStatus: 'out_for_delivery', cls: 'act-btn--primary' });
        }
        buttons.push({ label: 'Mark Completed', nextStatus: 'completed', cls: 'act-btn--success' });
        buttons.push({ label: 'Cancel', nextStatus: 'cancelled', cls: 'act-btn--danger' });
        break;
      case 'out_for_delivery':
        buttons.push({ label: 'Mark Completed', nextStatus: 'completed', cls: 'act-btn--success' });
        buttons.push({ label: 'Cancel', nextStatus: 'cancelled', cls: 'act-btn--danger' });
        break;
      default:
        break;
    }

    if (order.order_status !== 'rejected' && order.order_status !== 'cancelled') {
      if (order.payment_status !== 'paid') {
        buttons.push({ label: 'Mark Paid', nextPayment: 'paid', cls: 'act-btn--success' });
      } else {
        buttons.push({ label: 'Mark Unpaid', nextPayment: 'unpaid', cls: '' });
      }
    }

    return buttons;
  }

  function renderOrders() {
    const q = searchText.trim().toLowerCase();
    const filtered = allOrders.filter((o) => {
      if (activeFilter !== 'all' && o.order_status !== activeFilter) return false;
      if (q) {
        const hay = `${o.order_number} ${o.customer_name} ${o.customer_phone}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    if (!filtered.length) {
      ordersList.innerHTML = `<div class="admin-empty">
        <h2 class="admin-empty__title">No orders found</h2>
        <p class="admin-empty__text">${allOrders.length ? 'Try changing the status filter or search query.' : 'New customer orders will appear here.'}</p>
      </div>`;
      return;
    }

    ordersList.innerHTML = filtered
      .map((order) => {
        const modeLabel = order.fulfillment_type === 'delivery' ? 'Home Delivery' : 'Pickup';
        const items = Array.isArray(order.order_items) ? order.order_items : [];
        const buttons = getActionButtons(order);

        return `<article class="order-card${order.order_status === 'pending' ? ' order-card--pending' : ''}">
          <div class="order-card__head">
            <div>
              <h2 class="order-card__num">${escapeHtml(order.order_number)}</h2>
              <p class="order-card__time">${escapeHtml(formatIST(order.created_at))} · ${escapeHtml(modeLabel)} · ${escapeHtml(PAYMENT_LABELS[order.payment_method] || order.payment_method)}</p>
            </div>
            <div class="order-card__badges">
              <span class="status-badge status-badge--${escapeHtml(order.order_status)}">${escapeHtml(STATUS_LABELS[order.order_status] || order.order_status)}</span>
              <span class="pay-badge pay-badge--${escapeHtml(order.payment_status)}">${escapeHtml(PAYMENT_STATUS_LABELS[order.payment_status] || order.payment_status)}</span>
            </div>
          </div>

          <div class="order-card__grid">
            <div class="order-meta-list">
              <div><strong>${escapeHtml(order.customer_name)}</strong></div>
              <div><a href="tel:${escapeHtml(order.customer_phone)}">${escapeHtml(order.customer_phone)}</a></div>
              ${
                order.fulfillment_type === 'delivery' && order.delivery_address
                  ? `<div>${escapeHtml(order.delivery_address)}</div>`
                  : '<div>Counter pickup</div>'
              }
              ${
                order.free_treat_selected
                  ? `<div><strong>Free Treat:</strong> ${escapeHtml(order.free_treat_selected)}</div>`
                  : ''
              }
            </div>

            <ul class="order-items-ul">
              ${items
                .map((i) => {
                  const opts = [i.variant_label, i.extra_cheese ? 'Extra Cheese' : ''].filter(Boolean).join(', ');
                  return `<li>
                    <span>${escapeHtml(i.quantity)}× ${escapeHtml(i.product_name)}${opts ? ` <em>(${escapeHtml(opts)})</em>` : ''}</span>
                    <strong>${formatINR(i.subtotal)}</strong>
                  </li>`;
                })
                .join('')}
            </ul>
          </div>

          ${
            order.special_instructions
              ? `<div class="order-note-box"><strong>Note:</strong> ${escapeHtml(order.special_instructions)}</div>`
              : ''
          }

          <div class="order-card__foot">
            <span class="order-total-display">${formatINR(order.total_amount)}</span>
            <div class="order-actions">
              ${buttons
                .map((b) => {
                  if (b.nextStatus) {
                    return `<button type="button" class="act-btn ${b.cls}" data-order-id="${escapeHtml(order.id)}" data-order-num="${escapeHtml(order.order_number)}" data-next-status="${b.nextStatus}" data-label="${escapeHtml(b.label)}">${escapeHtml(b.label)}</button>`;
                  }
                  return `<button type="button" class="act-btn ${b.cls}" data-order-id="${escapeHtml(order.id)}" data-order-num="${escapeHtml(order.order_number)}" data-next-payment="${b.nextPayment}" data-label="${escapeHtml(b.label)}">${escapeHtml(b.label)}</button>`;
                })
                .join('')}
            </div>
          </div>
        </article>`;
      })
      .join('');
  }

  function openConfirm(action) {
    pendingAction = action;
    confirmTitle.textContent = action.label;
    confirmMessage.textContent = action.nextStatus
      ? `Update order ${action.orderNum} to "${STATUS_LABELS[action.nextStatus]}"? The customer's live tracking page will update immediately.`
      : `Mark order ${action.orderNum} payment as "${PAYMENT_STATUS_LABELS[action.nextPayment]}"?`;
    confirmNote.value = '';
    confirmNoteWrap.hidden = !action.nextStatus;
    confirmOkBtn.textContent = action.label;
    if (typeof confirmDialog.showModal === 'function') {
      confirmDialog.showModal();
    } else {
      confirmDialog.setAttribute('open', '');
    }
  }

  async function executeOrderUpdate(action, note) {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) {
      showLoginView('Your session expired. Please sign in again.');
      return;
    }

    const body = { order_id: action.orderId };
    if (action.nextStatus) body.order_status = action.nextStatus;
    if (action.nextPayment) body.payment_status = action.nextPayment;
    if (note) body.note = note;

    confirmOkBtn.disabled = true;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-update-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(result.error || 'Could not update order.');
      }

      showToast(`${action.orderNum} updated!`);
      await loadOrders();
    } catch (err) {
      ordersError.textContent = err.message || 'Order update failed.';
      ordersError.hidden = false;
    } finally {
      confirmOkBtn.disabled = false;
      confirmDialog.close();
      pendingAction = null;
    }
  }

  // Event bindings
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!supabaseClient) return;
    loginError.hidden = true;
    loginBtn.disabled = true;
    loginBtn.textContent = 'Signing in...';

    try {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: loginEmail.value.trim(),
        password: loginPassword.value,
      });
      if (error) throw error;
      loginPassword.value = '';
      await initSession(data.session);
    } catch (err) {
      loginError.textContent = err.message || 'Invalid email or password.';
      loginError.hidden = false;
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = 'Sign In';
    }
  });

  logoutBtn.addEventListener('click', async () => {
    if (supabaseClient) await supabaseClient.auth.signOut();
    currentSession = null;
    allOrders = [];
    showLoginView();
    showToast('Signed out');
  });

  adminTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      adminTabs.forEach((t) => t.classList.toggle('is-active', t === tab));
      ordersPanel.hidden = target !== 'orders';
      menuPanel.hidden = target !== 'menu';
    });
  });

  refreshOrdersBtn.addEventListener('click', loadOrders);

  orderSearch.addEventListener('input', () => {
    searchText = orderSearch.value;
    renderOrders();
  });

  statusFilters.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    activeFilter = chip.dataset.filter;
    renderFilterChips();
    renderOrders();
  });

  ordersList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-order-id]');
    if (!btn) return;
    openConfirm({
      orderId: btn.dataset.orderId,
      orderNum: btn.dataset.orderNum,
      nextStatus: btn.dataset.nextStatus || null,
      nextPayment: btn.dataset.nextPayment || null,
      label: btn.dataset.label,
    });
  });

  confirmCancelBtn.addEventListener('click', () => {
    pendingAction = null;
    confirmDialog.close();
  });

  confirmForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!pendingAction) return;
    executeOrderUpdate(pendingAction, confirmNote.value.trim());
  });

  // Boot
  (async () => {
    if (!supabaseClient) {
      showLoginView('Supabase configuration is missing.');
      return;
    }
    const { data } = await supabaseClient.auth.getSession();
    await initSession(data?.session || null);
  })();
})();
