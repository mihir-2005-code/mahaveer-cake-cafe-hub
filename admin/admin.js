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
  const feedbackPanel = document.getElementById('feedbackPanel');
  const menuPanel = document.getElementById('menuPanel');

  const refreshFeedbackBtn = document.getElementById('refreshFeedbackBtn');
  const fbKpiTotal = document.getElementById('fbKpiTotal');
  const fbKpiAvg = document.getElementById('fbKpiAvg');
  const fbKpiFive = document.getElementById('fbKpiFive');
  const fbKpiLow = document.getElementById('fbKpiLow');
  const feedbackRatingFilters = document.getElementById('feedbackRatingFilters');
  const feedbackAdminError = document.getElementById('feedbackAdminError');
  const adminFeedbackList = document.getElementById('adminFeedbackList');
  let allFeedback = [];
  let activeFeedbackFilter = 'all';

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
          'id, order_number, customer_name, customer_phone, delivery_address, fulfillment_type, special_instructions, subtotal, total_amount, free_treat_selected, payment_method, payment_status, order_status, created_at, updated_at, order_items(product_name, variant_label, extra_cheese, quantity, unit_price, subtotal), order_notifications(event_type, status, error_message, sent_at), order_feedback(rating, comment, created_at)'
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
        const notifs = Array.isArray(order.order_notifications) ? order.order_notifications : [];
        const sentCount = notifs.filter((n) => n.status === 'sent').length;
        const failedCount = notifs.filter((n) => n.status === 'failed').length;
        const skippedCount = notifs.filter((n) => n.status === 'skipped_unconfigured').length;
        let notifBadgeHtml = '';
        if (failedCount > 0) {
          notifBadgeHtml = `<span class="notif-chip notif-chip--failed" title="Check Supabase order_notifications for error details">WA: ${failedCount} failed</span>`;
        } else if (sentCount > 0) {
          notifBadgeHtml = `<span class="notif-chip notif-chip--sent">WA: ${sentCount} sent</span>`;
        } else if (skippedCount > 0) {
          notifBadgeHtml = `<span class="notif-chip notif-chip--skipped_unconfigured" title="WhatsApp Business API secrets not configured yet">WA: Not configured</span>`;
        }
        const fbRow = Array.isArray(order.order_feedback)
          ? order.order_feedback[0]
          : order.order_feedback || null;
        const feedbackChipHtml = fbRow && fbRow.rating
          ? `<button type="button" class="notif-chip notif-chip--feedback" data-open-feedback-tab="1" title="View private customer feedback">★ ${escapeHtml(fbRow.rating)}/5 Feedback</button>`
          : '';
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
              ${notifBadgeHtml}
              ${feedbackChipHtml}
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

      const notes = [`${action.orderNum} updated!`];
      if (result.broadcast_sent === false && !result.unchanged) {
        notes.push('(polling fallback will sync customer)');
      }
      if (result.notification?.status === 'sent') {
        notes.push('WhatsApp sent');
      } else if (result.notification?.status === 'failed') {
        notes.push('WhatsApp failed');
      }
      showToast(notes.join(' · '));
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

  function switchAdminTab(target) {
    adminTabs.forEach((t) => t.classList.toggle('is-active', t.dataset.tab === target));
    ordersPanel.hidden = target !== 'orders';
    if (feedbackPanel) feedbackPanel.hidden = target !== 'feedback';
    menuPanel.hidden = target !== 'menu';
    if (target === 'feedback' && currentSession) {
      loadFeedback();
    } else if (target === 'menu' && currentSession) {
      loadMenuManagementData();
    }
  }

  adminTabs.forEach((tab) => {
    tab.addEventListener('click', () => switchAdminTab(tab.dataset.tab));
  });

  // ========================================================================
  // Private Customer Feedback (Admin-only via RLS)
  // ========================================================================
  const FEEDBACK_FILTERS = ['all', '5', '4', '3', '2', '1'];

  function renderFeedbackFilterChips() {
    if (!feedbackRatingFilters) return;
    feedbackRatingFilters.innerHTML = FEEDBACK_FILTERS.map((val) => {
      const label = val === 'all' ? 'All Ratings' : `${val} ★`;
      return `<button type="button" class="filter-chip${activeFeedbackFilter === val ? ' is-active' : ''}" data-fb-filter="${val}">${escapeHtml(label)}</button>`;
    }).join('');
  }

  function renderFeedbackList() {
    if (!adminFeedbackList) return;
    const filtered = allFeedback.filter((f) => {
      if (activeFeedbackFilter === 'all') return true;
      return String(f.rating) === activeFeedbackFilter;
    });

    if (!filtered.length) {
      adminFeedbackList.innerHTML = `<div class="admin-empty">
        <h2 class="admin-empty__title">No feedback yet</h2>
        <p class="admin-empty__text">${
          allFeedback.length
            ? 'No feedback matches the selected star rating.'
            : 'Private customer feedback submitted after completed orders will appear here.'
        }</p>
      </div>`;
      return;
    }

    adminFeedbackList.innerHTML = filtered
      .map((f) => {
        const ord = f.orders || {};
        const stars = Array.from({ length: 5 }, (_, i) =>
          i < f.rating ? '<span>★</span>' : '<span class="feedback-stars-display__empty">★</span>'
        ).join('');
        const modeLabel = ord.fulfillment_type === 'delivery' ? 'Home Delivery' : 'Pickup';
        return `<article class="feedback-admin-card${f.rating <= 3 ? ' feedback-admin-card--low' : ''}">
          <div class="feedback-admin-head">
            <div>
              <h2 class="order-card__num">${escapeHtml(ord.order_number || 'Order')}</h2>
              <p class="order-card__time">${escapeHtml(formatIST(f.created_at))} · ${escapeHtml(modeLabel)}${
                ord.total_amount != null ? ` · ${formatINR(ord.total_amount)}` : ''
              }</p>
            </div>
            <div class="feedback-stars-display" aria-label="${f.rating} out of 5 stars">
              ${stars}
              <span class="feedback-stars-display__num">${f.rating}/5</span>
            </div>
          </div>

          ${
            f.comment
              ? `<p class="feedback-admin-comment">${escapeHtml(f.comment)}</p>`
              : '<p class="feedback-admin-empty-comment">No written comment (rating only).</p>'
          }

          <div class="feedback-admin-meta">
            ${ord.customer_name ? `<strong>${escapeHtml(ord.customer_name)}</strong>` : ''}
            ${
              ord.customer_phone
                ? `<a href="tel:${escapeHtml(ord.customer_phone)}">${escapeHtml(ord.customer_phone)}</a>`
                : ''
            }
          </div>
        </article>`;
      })
      .join('');
  }

  function updateFeedbackKPIs() {
    const total = allFeedback.length;
    const five = allFeedback.filter((f) => f.rating === 5).length;
    const low = allFeedback.filter((f) => f.rating <= 3).length;
    const avg = total
      ? (allFeedback.reduce((sum, f) => sum + Number(f.rating || 0), 0) / total).toFixed(1)
      : '—';

    if (fbKpiTotal) fbKpiTotal.textContent = String(total);
    if (fbKpiAvg) fbKpiAvg.textContent = total ? `${avg} / 5` : '—';
    if (fbKpiFive) fbKpiFive.textContent = String(five);
    if (fbKpiLow) fbKpiLow.textContent = String(low);
  }

  async function loadFeedback() {
    if (!currentSession || !adminFeedbackList) return;
    if (feedbackAdminError) feedbackAdminError.hidden = true;
    if (refreshFeedbackBtn) refreshFeedbackBtn.disabled = true;

    try {
      const { data, error } = await supabaseClient
        .from('order_feedback')
        .select('id, rating, comment, created_at, orders(order_number, customer_name, customer_phone, fulfillment_type, total_amount)')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) throw error;
      allFeedback = Array.isArray(data) ? data : [];
      renderFeedbackFilterChips();
      updateFeedbackKPIs();
      renderFeedbackList();
    } catch (err) {
      if (feedbackAdminError) {
        feedbackAdminError.textContent = err.message || 'Could not load customer feedback.';
        feedbackAdminError.hidden = false;
      }
    } finally {
      if (refreshFeedbackBtn) refreshFeedbackBtn.disabled = false;
    }
  }

  if (refreshFeedbackBtn) refreshFeedbackBtn.addEventListener('click', loadFeedback);
  if (feedbackRatingFilters) {
    feedbackRatingFilters.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-fb-filter]');
      if (!chip) return;
      activeFeedbackFilter = chip.dataset.fbFilter;
      renderFeedbackFilterChips();
      renderFeedbackList();
    });
  }

  // ========================================================================
  // Phase 6: Menu & Store Settings Management
  // ========================================================================
  const menuError = document.getElementById('menuError');
  const settingsForm = document.getElementById('settingsForm');
  const setAcceptingOrders = document.getElementById('setAcceptingOrders');
  const setUpiEnabled = document.getElementById('setUpiEnabled');
  const setUpiId = document.getElementById('setUpiId');
  const setUpiName = document.getElementById('setUpiName');
  const setFreeThreshold = document.getElementById('setFreeThreshold');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');

  const toggleCatFormBtn = document.getElementById('toggleCatFormBtn');
  const categoryForm = document.getElementById('categoryForm');
  const catEditId = document.getElementById('catEditId');
  const catName = document.getElementById('catName');
  const catSlug = document.getElementById('catSlug');
  const catOrder = document.getElementById('catOrder');
  const cancelCatBtn = document.getElementById('cancelCatBtn');
  const adminCategoryList = document.getElementById('adminCategoryList');

  const addProductBtn = document.getElementById('addProductBtn');
  const adminProductCount = document.getElementById('adminProductCount');
  const adminProductSearch = document.getElementById('adminProductSearch');
  const adminProductCategoryFilter = document.getElementById('adminProductCategoryFilter');
  const adminProductList = document.getElementById('adminProductList');

  const productDialog = document.getElementById('productDialog');
  const productDialogTitle = document.getElementById('productDialogTitle');
  const closeProductDialogBtn = document.getElementById('closeProductDialogBtn');
  const cancelProductBtn = document.getElementById('cancelProductBtn');
  const productForm = document.getElementById('productForm');
  const prodId = document.getElementById('prodId');
  const prodName = document.getElementById('prodName');
  const prodSku = document.getElementById('prodSku');
  const prodCategory = document.getElementById('prodCategory');
  const prodPrice = document.getElementById('prodPrice');
  const prodDesc = document.getElementById('prodDesc');
  const prodBadge = document.getElementById('prodBadge');
  const prodOrder = document.getElementById('prodOrder');
  const prodVeg = document.getElementById('prodVeg');
  const prodAvailable = document.getElementById('prodAvailable');
  const prodCheese = document.getElementById('prodCheese');
  const prodCheesePriceWrap = document.getElementById('prodCheesePriceWrap');
  const prodCheesePrice = document.getElementById('prodCheesePrice');
  const addVariantRowBtn = document.getElementById('addVariantRowBtn');
  const variantRowsEl = document.getElementById('variantRows');
  const productFormError = document.getElementById('productFormError');
  const saveProductBtn = document.getElementById('saveProductBtn');

  let adminCategories = [];
  let adminProducts = [];
  let adminVariants = [];
  let prodSearchText = '';
  let prodCatFilter = 'all';

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  async function loadMenuManagementData() {
    if (!currentSession) return;
    menuError.hidden = true;
    try {
      const [settingsRes, catRes, prodRes, varRes] = await Promise.all([
        supabaseClient.from('store_settings').select('*').eq('id', 1).maybeSingle(),
        supabaseClient.from('categories').select('*').order('sort_order', { ascending: true }),
        supabaseClient.from('products').select('*').order('sort_order', { ascending: true }),
        supabaseClient.from('product_variants').select('*').order('sort_order', { ascending: true }),
      ]);

      if (settingsRes.error) throw settingsRes.error;
      if (catRes.error) throw catRes.error;
      if (prodRes.error) throw prodRes.error;
      if (varRes.error) throw varRes.error;

      if (settingsRes.data) {
        setAcceptingOrders.checked = settingsRes.data.is_accepting_orders;
        setUpiEnabled.checked = settingsRes.data.upi_enabled;
        setUpiId.value = settingsRes.data.upi_id || '';
        setUpiName.value = settingsRes.data.upi_payee_name || 'Mahaveer Cake & Cafe Hub';
        setFreeThreshold.value = Number(settingsRes.data.free_treat_threshold ?? 999);
      }

      adminCategories = catRes.data || [];
      adminProducts = prodRes.data || [];
      adminVariants = varRes.data || [];

      renderAdminCategories();
      renderProductCategorySelects();
      renderAdminProducts();
    } catch (err) {
      menuError.textContent = err.message || 'Could not load menu management data.';
      menuError.hidden = false;
    }
  }

  function renderAdminCategories() {
    adminCategoryList.innerHTML = adminCategories
      .map(
        (c) => `<span class="cat-chip">
          <span>${escapeHtml(c.name)} <small style="opacity:0.6;">#${c.sort_order}</small></span>
          <button type="button" class="cat-chip__btn" data-edit-cat="${escapeHtml(c.id)}">Edit</button>
          <button type="button" class="cat-chip__btn cat-chip__btn--del" data-del-cat="${escapeHtml(c.id)}" data-del-cat-name="${escapeHtml(c.name)}">&times;</button>
        </span>`
      )
      .join('');
  }

  function renderProductCategorySelects() {
    const prevFilter = adminProductCategoryFilter.value || 'all';
    adminProductCategoryFilter.innerHTML =
      '<option value="all">All Categories</option>' +
      adminCategories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
    adminProductCategoryFilter.value = prevFilter;

    prodCategory.innerHTML = adminCategories
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  function renderAdminProducts() {
    const catById = new Map(adminCategories.map((c) => [c.id, c.name]));
    const q = prodSearchText.trim().toLowerCase();
    const filtered = adminProducts.filter((p) => {
      if (prodCatFilter !== 'all' && p.category_id !== prodCatFilter) return false;
      if (q && !`${p.name} ${p.sku} ${p.description || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    adminProductCount.textContent = `${filtered.length} of ${adminProducts.length} products`;

    if (!filtered.length) {
      adminProductList.innerHTML = '<div class="admin-empty">No matching products found.</div>';
      return;
    }

    adminProductList.innerHTML = filtered
      .map((p) => {
        const vars = adminVariants.filter((v) => v.product_id === p.id);
        let priceLabel = formatINR(p.price);
        if (vars.length) {
          const prices = vars.map((v) => Number(v.price));
          const min = Math.min(...prices);
          const max = Math.max(...prices);
          priceLabel = min === max ? formatINR(min) : `${formatINR(min)} – ${formatINR(max)}`;
          priceLabel += ` (${vars.length} variants)`;
        }
        const fssai = p.is_vegetarian ? 'fssai-mark--veg' : 'fssai-mark--nonveg';

        return `<div class="admin-product-row${p.is_available ? '' : ' is-unavailable'}">
          <div class="admin-product-info">
            <div class="admin-product-name">
              <span class="fssai-mark ${fssai}"></span>
              <span>${escapeHtml(p.name)}</span>
              ${!p.is_available ? '<span class="pay-badge pay-badge--pending_verification">Unavailable</span>' : ''}
            </div>
            <div class="admin-product-meta">${escapeHtml(catById.get(p.category_id) || '—')} · ${escapeHtml(priceLabel)}${p.allow_extra_cheese ? ` · +Cheese ${formatINR(p.extra_cheese_price)}` : ''}</div>
          </div>
          <div class="admin-product-actions">
            <button type="button" class="act-btn ${p.is_available ? '' : 'act-btn--success'}" data-toggle-prod="${escapeHtml(p.id)}" data-curr-avail="${p.is_available ? '1' : '0'}">${p.is_available ? 'Mark Unavailable' : 'Make Available'}</button>
            <button type="button" class="act-btn" data-edit-prod="${escapeHtml(p.id)}">Edit</button>
            <button type="button" class="act-btn act-btn--danger" data-del-prod="${escapeHtml(p.id)}" data-del-prod-name="${escapeHtml(p.name)}">Delete</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function addVariantRow(v = {}) {
    const row = document.createElement('div');
    row.className = 'variant-row';
    row.dataset.variantId = v.id || '';
    row.innerHTML = `
      <input type="text" class="v-label" placeholder="e.g., S / M / L" value="${escapeHtml(v.label || '')}" required maxlength="60" />
      <input type="number" class="v-price" placeholder="₹" min="0" step="1" value="${v.price != null ? escapeHtml(v.price) : ''}" required />
      <label><input type="checkbox" class="v-default" ${v.is_default ? 'checked' : ''} /> Default</label>
      <label><input type="checkbox" class="v-avail" ${v.is_available !== false ? 'checked' : ''} /> Avail</label>
      <button type="button" class="cat-chip__btn cat-chip__btn--del v-remove" aria-label="Remove variant">&times;</button>
    `;
    row.querySelector('.v-remove').addEventListener('click', () => row.remove());
    variantRowsEl.appendChild(row);
  }

  function openProductModal(product = null) {
    productFormError.hidden = true;
    variantRowsEl.innerHTML = '';

    if (product) {
      productDialogTitle.textContent = `Edit ${product.name}`;
      prodId.value = product.id;
      prodName.value = product.name;
      prodSku.value = product.sku;
      prodCategory.value = product.category_id;
      prodPrice.value = Number(product.price);
      prodDesc.value = product.description || '';
      prodBadge.value = product.badge || '';
      prodOrder.value = product.sort_order ?? 0;
      prodVeg.checked = Boolean(product.is_vegetarian);
      prodAvailable.checked = Boolean(product.is_available);
      prodCheese.checked = Boolean(product.allow_extra_cheese);
      prodCheesePrice.value = Number(product.extra_cheese_price || 10);
      prodCheesePriceWrap.hidden = !product.allow_extra_cheese;

      const vars = adminVariants.filter((v) => v.product_id === product.id);
      vars.forEach((v) => addVariantRow(v));
    } else {
      productDialogTitle.textContent = 'Add Product';
      prodId.value = '';
      productForm.reset();
      prodVeg.checked = true;
      prodAvailable.checked = true;
      prodCheese.checked = false;
      prodCheesePrice.value = 10;
      prodCheesePriceWrap.hidden = true;
      prodOrder.value = adminProducts.length + 1;
    }

    if (typeof productDialog.showModal === 'function') productDialog.showModal();
    else productDialog.setAttribute('open', '');
  }

  // Settings submit
  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    menuError.hidden = true;
    if (setUpiEnabled.checked && setUpiId.value.trim().length < 3) {
      menuError.textContent = 'Please enter a valid UPI ID before enabling Direct UPI Payment.';
      menuError.hidden = false;
      return;
    }
    saveSettingsBtn.disabled = true;
    try {
      const { error } = await supabaseClient
        .from('store_settings')
        .update({
          is_accepting_orders: setAcceptingOrders.checked,
          upi_enabled: setUpiEnabled.checked,
          upi_id: setUpiId.value.trim() || null,
          upi_payee_name: setUpiName.value.trim() || 'Mahaveer Cake & Cafe Hub',
          free_treat_threshold: Math.max(0, Number(setFreeThreshold.value || 0)),
        })
        .eq('id', 1);
      if (error) throw error;
      showToast('Store settings saved!');
    } catch (err) {
      menuError.textContent = err.message || 'Could not save store settings.';
      menuError.hidden = false;
    } finally {
      saveSettingsBtn.disabled = false;
    }
  });

  // Categories handlers
  toggleCatFormBtn.addEventListener('click', () => {
    catEditId.value = '';
    categoryForm.reset();
    catOrder.value = adminCategories.length + 1;
    categoryForm.hidden = false;
    catName.focus();
  });

  cancelCatBtn.addEventListener('click', () => {
    categoryForm.hidden = true;
  });

  catName.addEventListener('input', () => {
    if (!catEditId.value) catSlug.value = slugify(catName.value);
  });

  categoryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    menuError.hidden = true;
    try {
      const payload = {
        name: catName.value.trim(),
        slug: slugify(catSlug.value),
        sort_order: Number(catOrder.value || 0),
      };
      let res;
      if (catEditId.value) {
        res = await supabaseClient.from('categories').update(payload).eq('id', catEditId.value);
      } else {
        res = await supabaseClient.from('categories').insert(payload);
      }
      if (res.error) throw res.error;
      categoryForm.hidden = true;
      showToast('Category saved!');
      await loadMenuManagementData();
    } catch (err) {
      menuError.textContent = err.message || 'Could not save category.';
      menuError.hidden = false;
    }
  });

  adminCategoryList.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-cat]');
    if (editBtn) {
      const c = adminCategories.find((x) => x.id === editBtn.dataset.editCat);
      if (!c) return;
      catEditId.value = c.id;
      catName.value = c.name;
      catSlug.value = c.slug;
      catOrder.value = c.sort_order;
      categoryForm.hidden = false;
      catName.focus();
      return;
    }
    const delBtn = e.target.closest('[data-del-cat]');
    if (delBtn) {
      const ok = window.confirm(`Delete category "${delBtn.dataset.delCatName}"? (Only works if empty.)`);
      if (!ok) return;
      const { error } = await supabaseClient.from('categories').delete().eq('id', delBtn.dataset.delCat);
      if (error) {
        menuError.textContent = 'Cannot delete category while products still belong to it.';
        menuError.hidden = false;
        return;
      }
      showToast('Category deleted');
      await loadMenuManagementData();
    }
  });

  // Products handlers
  addProductBtn.addEventListener('click', () => openProductModal(null));
  closeProductDialogBtn.addEventListener('click', () => productDialog.close());
  cancelProductBtn.addEventListener('click', () => productDialog.close());
  addVariantRowBtn.addEventListener('click', () => addVariantRow());
  prodCheese.addEventListener('change', () => {
    prodCheesePriceWrap.hidden = !prodCheese.checked;
  });
  prodName.addEventListener('input', () => {
    if (!prodId.value) prodSku.value = slugify(prodName.value);
  });

  adminProductSearch.addEventListener('input', () => {
    prodSearchText = adminProductSearch.value;
    renderAdminProducts();
  });
  adminProductCategoryFilter.addEventListener('change', () => {
    prodCatFilter = adminProductCategoryFilter.value;
    renderAdminProducts();
  });

  adminProductList.addEventListener('click', async (e) => {
    const toggleBtn = e.target.closest('[data-toggle-prod]');
    if (toggleBtn) {
      const nextAvail = toggleBtn.dataset.currAvail !== '1';
      const { error } = await supabaseClient
        .from('products')
        .update({ is_available: nextAvail })
        .eq('id', toggleBtn.dataset.toggleProd);
      if (error) {
        menuError.textContent = error.message;
        menuError.hidden = false;
        return;
      }
      showToast(nextAvail ? 'Marked available' : 'Marked unavailable');
      await loadMenuManagementData();
      return;
    }

    const editBtn = e.target.closest('[data-edit-prod]');
    if (editBtn) {
      const p = adminProducts.find((x) => x.id === editBtn.dataset.editProd);
      if (p) openProductModal(p);
      return;
    }

    const delBtn = e.target.closest('[data-del-prod]');
    if (delBtn) {
      const ok = window.confirm(`Delete product "${delBtn.dataset.delProdName}"? Past orders will keep their saved snapshot.`);
      if (!ok) return;
      const { error } = await supabaseClient.from('products').delete().eq('id', delBtn.dataset.delProd);
      if (error) {
        menuError.textContent = error.message;
        menuError.hidden = false;
        return;
      }
      showToast('Product deleted');
      await loadMenuManagementData();
    }
  });

  productForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    productFormError.hidden = true;
    saveProductBtn.disabled = true;

    try {
      const allowCheese = prodCheese.checked;
      const basePayload = {
        category_id: prodCategory.value,
        sku: slugify(prodSku.value),
        name: prodName.value.trim(),
        description: prodDesc.value.trim(),
        price: Math.max(0, Number(prodPrice.value)),
        badge: prodBadge.value.trim() || null,
        is_vegetarian: prodVeg.checked,
        is_available: prodAvailable.checked,
        allow_extra_cheese: allowCheese,
        extra_cheese_price: allowCheese ? Math.max(0, Number(prodCheesePrice.value || 0)) : 0,
        sort_order: Number(prodOrder.value || 0),
      };

      let savedId = prodId.value;
      if (savedId) {
        const { error } = await supabaseClient.from('products').update(basePayload).eq('id', savedId);
        if (error) throw error;
      } else {
        const { data, error } = await supabaseClient.from('products').insert(basePayload).select('id').single();
        if (error) throw error;
        savedId = data.id;
      }

      // Sync variants (update existing, insert new, delete removed)
      const domRows = Array.from(variantRowsEl.querySelectorAll('.variant-row'));
      const keptIds = new Set();
      const existingForProduct = adminVariants.filter((v) => v.product_id === savedId);

      for (let i = 0; i < domRows.length; i++) {
        const row = domRows[i];
        const vId = row.dataset.variantId;
        const vPayload = {
          product_id: savedId,
          label: row.querySelector('.v-label').value.trim(),
          price: Math.max(0, Number(row.querySelector('.v-price').value)),
          is_default: row.querySelector('.v-default').checked,
          is_available: row.querySelector('.v-avail').checked,
          sort_order: i + 1,
        };
        if (vId) {
          keptIds.add(vId);
          const { error } = await supabaseClient.from('product_variants').update(vPayload).eq('id', vId);
          if (error) throw error;
        } else {
          const { error } = await supabaseClient.from('product_variants').insert(vPayload);
          if (error) throw error;
        }
      }

      const toDelete = existingForProduct.filter((v) => !keptIds.has(v.id)).map((v) => v.id);
      if (toDelete.length) {
        await supabaseClient.from('product_variants').delete().in('id', toDelete);
      }

      productDialog.close();
      showToast('Product saved!');
      await loadMenuManagementData();
    } catch (err) {
      productFormError.textContent = err.message || 'Could not save product.';
      productFormError.hidden = false;
    } finally {
      saveProductBtn.disabled = false;
    }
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
    if (e.target.closest('[data-open-feedback-tab]')) {
      switchAdminTab('feedback');
      return;
    }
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
