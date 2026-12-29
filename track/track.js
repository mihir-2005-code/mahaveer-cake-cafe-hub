/* ==========================================================================
   Mahaveer Cake & Cafe Hub — Live Customer Order Tracking
   Uses token-verified `track-order` Edge Function + PII-free Realtime Broadcast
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
    pending: 'Pending Confirmation',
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

  const params = new URLSearchParams(window.location.search);
  const trackingToken = (params.get('token') || '').trim();

  // DOM refs
  const trackLoading = document.getElementById('trackLoading');
  const trackError = document.getElementById('trackError');
  const trackErrorTitle = document.getElementById('trackErrorTitle');
  const trackErrorMessage = document.getElementById('trackErrorMessage');
  const trackContent = document.getElementById('trackContent');

  const orderNumberEl = document.getElementById('orderNumber');
  const orderMetaEl = document.getElementById('orderMeta');
  const statusBadgeEl = document.getElementById('statusBadge');
  const livePillEl = document.getElementById('livePill');
  const liveTextEl = document.getElementById('liveText');
  const progressStepsEl = document.getElementById('progressSteps');
  const terminalBannerEl = document.getElementById('terminalBanner');

  const trackUpiBox = document.getElementById('trackUpiBox');
  const trackUpiAmount = document.getElementById('trackUpiAmount');
  const trackUpiId = document.getElementById('trackUpiId');
  const trackUpiName = document.getElementById('trackUpiName');
  const trackUpiRef = document.getElementById('trackUpiRef');

  const timelineEl = document.getElementById('orderTimeline');
  const itemsEl = document.getElementById('orderItems');
  const freebieSummaryRow = document.getElementById('freebieSummaryRow');
  const freebieSummaryText = document.getElementById('freebieSummaryText');
  const paymentSummaryEl = document.getElementById('paymentSummary');
  const paymentStatusTextEl = document.getElementById('paymentStatusText');
  const orderTotalEl = document.getElementById('orderTotal');
  const instructionsBox = document.getElementById('instructionsBox');
  const instructionsText = document.getElementById('instructionsText');

  const copyLinkBtn = document.getElementById('copyLinkBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const toastEl = document.getElementById('toast');

  let currentOrder = null;
  let realtimeSub = null;
  let pollTimer = null;
  let toastTimer = null;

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
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2800);
  }

  function showError(title, message) {
    trackLoading.hidden = true;
    trackContent.hidden = true;
    trackError.hidden = false;
    trackErrorTitle.textContent = title;
    trackErrorMessage.textContent = message;
  }

  function getStepsForOrder(order) {
    const base = [
      { key: 'pending', label: 'Received' },
      { key: 'accepted', label: 'Accepted' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'ready', label: 'Ready' },
    ];
    if (order.fulfillment_type === 'delivery') {
      base.push({ key: 'out_for_delivery', label: 'On the Way' });
    }
    base.push({ key: 'completed', label: 'Completed' });
    return base;
  }

  function renderOrder(order) {
    currentOrder = order;
    trackLoading.hidden = true;
    trackError.hidden = true;
    trackContent.hidden = false;

    orderNumberEl.textContent = order.order_number;
    const modeLabel = order.fulfillment_type === 'delivery' ? 'Home Delivery' : 'Pickup';
    orderMetaEl.textContent = `${modeLabel} · ${order.customer_first_name} (${order.customer_phone_masked}) · Placed ${formatIST(order.created_at)}`;

    statusBadgeEl.className = `status-badge status-badge--${order.order_status}`;
    statusBadgeEl.textContent = STATUS_LABELS[order.order_status] || order.order_status;

    // Progress stepper
    const steps = getStepsForOrder(order);
    const isTerminalBad = order.order_status === 'rejected' || order.order_status === 'cancelled';
    const currentIdx = steps.findIndex((s) => s.key === order.order_status);

    progressStepsEl.hidden = isTerminalBad;
    if (!isTerminalBad) {
      progressStepsEl.innerHTML = steps
        .map((s, idx) => {
          let cls = 'step-node';
          if (order.order_status === 'completed' || idx < currentIdx) cls += ' is-done';
          else if (idx === currentIdx) cls += ' is-active';
          return `<div class="${cls}">
            <span class="step-circle">${idx < currentIdx || order.order_status === 'completed' ? '✓' : idx + 1}</span>
            <span class="step-label">${escapeHtml(s.label)}</span>
          </div>`;
        })
        .join('');
    }

    if (isTerminalBad) {
      terminalBannerEl.hidden = false;
      terminalBannerEl.textContent =
        order.order_status === 'rejected'
          ? 'This order was rejected by the cafe. Please call +91 77355 66669 if you have questions.'
          : 'This order has been cancelled.';
    } else {
      terminalBannerEl.hidden = true;
    }

    // UPI payment instructions (only when unpaid UPI & enabled)
    if (order.upi_details && order.upi_details.upi_id && order.payment_status !== 'paid' && !isTerminalBad) {
      trackUpiBox.hidden = false;
      trackUpiAmount.textContent = formatINR(order.upi_details.amount);
      trackUpiId.textContent = order.upi_details.upi_id;
      trackUpiName.textContent = order.upi_details.payee_name || 'Mahaveer Cake & Cafe Hub';
      trackUpiRef.textContent = order.order_number;
    } else {
      trackUpiBox.hidden = true;
    }

    // Timeline
    const timeline = Array.isArray(order.timeline) ? order.timeline : [];
    timelineEl.innerHTML = timeline
      .slice()
      .reverse()
      .map(
        (entry) => `<li class="timeline-item">
          <p class="timeline-item__title">${escapeHtml(STATUS_LABELS[entry.status] || entry.status)}</p>
          ${entry.note ? `<p class="timeline-item__note">${escapeHtml(entry.note)}</p>` : ''}
          <p class="timeline-item__time">${escapeHtml(formatIST(entry.created_at))}</p>
        </li>`
      )
      .join('');

    // Items
    const items = Array.isArray(order.items) ? order.items : [];
    itemsEl.innerHTML = items
      .map((item) => {
        const meta = [];
        if (item.variant_label) meta.push(item.variant_label);
        if (item.extra_cheese) meta.push('Extra Cheese');
        meta.push(`${item.quantity} × ${formatINR(item.unit_price)}`);
        return `<li class="track-item">
          <div>
            <div class="track-item__name">${escapeHtml(item.product_name)}</div>
            <div class="track-item__meta">${escapeHtml(meta.join(' · '))}</div>
          </div>
          <span class="track-item__price">${formatINR(item.subtotal)}</span>
        </li>`;
      })
      .join('');

    if (order.free_treat_selected) {
      freebieSummaryRow.hidden = false;
      freebieSummaryText.textContent = `Free ${order.free_treat_selected}`;
    } else {
      freebieSummaryRow.hidden = true;
    }

    paymentSummaryEl.textContent = PAYMENT_LABELS[order.payment_method] || order.payment_method;
    paymentStatusTextEl.textContent = PAYMENT_STATUS_LABELS[order.payment_status] || order.payment_status;
    orderTotalEl.textContent = formatINR(order.total_amount);

    if (order.special_instructions) {
      instructionsBox.hidden = false;
      instructionsText.textContent = order.special_instructions;
    } else {
      instructionsBox.hidden = true;
    }
  }

  async function fetchOrder({ silent = false } = {}) {
    if (!trackingToken) {
      showError(
        'Missing tracking token',
        'Please open the full tracking link provided after placing your order.'
      );
      return null;
    }
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      showError('Configuration error', 'Tracking service is unavailable right now.');
      return null;
    }

    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/track-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
        },
        body: JSON.stringify({ token: trackingToken }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent) {
          showError(
            res.status === 404 ? 'Order not found' : 'Unable to load order',
            data.error || 'Please verify your tracking link or call the cafe.'
          );
        }
        return null;
      }

      renderOrder(data);
      return data;
    } catch {
      if (!silent) {
        showError('Connection error', 'Could not reach the tracking service. Please try again.');
      }
      return null;
    }
  }

  function startPollingFallback() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrder({ silent: true });
      }
    }, 12000);
  }

  function stopPollingFallback() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function subscribeRealtime(channelKey) {
    if (!supabaseClient || !channelKey || realtimeSub) return;

    const topic = `order:${channelKey}`;
    realtimeSub = supabaseClient
      .channel(topic, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'status_update' }, (msg) => {
        const update = msg?.payload;
        if (!update || !currentOrder) return;

        const nextStatus = update.order_status || currentOrder.order_status;
        const statusChanged = nextStatus !== currentOrder.order_status;
        const paymentChanged = Boolean(update.payment_status && update.payment_status !== currentOrder.payment_status);

        currentOrder.order_status = nextStatus;
        if (update.payment_status) {
          currentOrder.payment_status = update.payment_status;
        }
        if (update.updated_at) {
          currentOrder.updated_at = update.updated_at;
        }
        if (statusChanged) {
          currentOrder.timeline = [
            ...(currentOrder.timeline || []),
            {
              status: nextStatus,
              note: update.note || null,
              created_at: update.updated_at || new Date().toISOString(),
            },
          ];
          showToast(`Status updated: ${STATUS_LABELS[nextStatus] || nextStatus}`);
        } else if (paymentChanged) {
          showToast(`Payment updated: ${PAYMENT_STATUS_LABELS[update.payment_status] || update.payment_status}`);
        }

        renderOrder(currentOrder);
        // Resync full authoritative timeline from server
        fetchOrder({ silent: true });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          livePillEl.classList.add('is-live');
          liveTextEl.textContent = 'Live updates active';
          stopPollingFallback();
          if (currentOrder) fetchOrder({ silent: true });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          livePillEl.classList.remove('is-live');
          liveTextEl.textContent = 'Auto-refreshing…';
          startPollingFallback();
        }
      });
  }

  copyLinkBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Tracking link copied!');
    } catch {
      showToast('Copy the URL from your browser address bar.');
    }
  });

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    await fetchOrder({ silent: true });
    refreshBtn.disabled = false;
    showToast('Status refreshed');
  });

  const syncIfActive = () => {
    if (document.visibilityState === 'visible' && currentOrder) {
      fetchOrder({ silent: true });
    }
  };

  document.addEventListener('visibilitychange', syncIfActive);
  window.addEventListener('focus', syncIfActive);
  window.addEventListener('online', syncIfActive);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && currentOrder) fetchOrder({ silent: true });
  });
  window.addEventListener('pagehide', () => {
    stopPollingFallback();
    if (realtimeSub && supabaseClient) {
      supabaseClient.removeChannel(realtimeSub);
      realtimeSub = null;
    }
  });

  (async () => {
    const order = await fetchOrder();
    if (order && order.realtime_channel) {
      subscribeRealtime(order.realtime_channel);
    }
  })();
})();
