/* ==========================================================================
   Mahaveer Cake & Cafe Hub — Live Customer Order Tracking
   Token-verified `track-order` Edge Function + PII-free Realtime Broadcast
   + continuous 12s visibility-aware polling fallback + safe auto-reconnect
   ========================================================================== */

(() => {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const SUPABASE_URL = CONFIG.SUPABASE_URL || '';
  const SUPABASE_KEY = CONFIG.SUPABASE_PUBLISHABLE_KEY || '';
  const POLL_INTERVAL_MS = 12000;
  const FETCH_TIMEOUT_MS = 10000;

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

  const STATUS_DESCRIPTIONS = {
    pending: 'We have received your order and are waiting for the cafe to confirm it.',
    accepted: 'Your order has been accepted and queued for preparation.',
    preparing: 'Our kitchen is freshly preparing your order.',
    ready: 'Your order is ready!',
    out_for_delivery: 'Your order is on the way to your delivery address.',
    completed: 'Order completed. Thank you for ordering from Mahaveer Cake & Cafe Hub!',
    rejected: 'Sorry, the cafe could not accept this order right now.',
    cancelled: 'This order has been cancelled.',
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
  const statusDescEl = document.getElementById('statusDesc');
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

  const feedbackSection = document.getElementById('feedbackSection');
  const feedbackFormWrap = document.getElementById('feedbackFormWrap');
  const feedbackDone = document.getElementById('feedbackDone');
  const feedbackForm = document.getElementById('feedbackForm');
  const feedbackStars = document.getElementById('feedbackStars');
  const feedbackRatingLabel = document.getElementById('feedbackRatingLabel');
  const feedbackComment = document.getElementById('feedbackComment');
  const feedbackCharCount = document.getElementById('feedbackCharCount');
  const feedbackError = document.getElementById('feedbackError');
  const submitFeedbackBtn = document.getElementById('submitFeedbackBtn');

  const RATING_TEXTS = {
    1: '1 / 5 · Poor',
    2: '2 / 5 · Fair',
    3: '3 / 5 · Good',
    4: '4 / 5 · Very Good',
    5: '5 / 5 · Loved it!',
  };
  let selectedRating = 0;
  let feedbackSubmittedLocal = false;
  let scrolledToFeedback = false;

  let currentOrder = null;
  let realtimeSub = null;
  let activeChannelKey = '';
  let isSubscribing = false;
  let isRealtimeConnected = false;
  let pollTimer = null;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let fetchInFlight = false;
  let pendingRefetch = false;
  let lastKnownStatus = null;
  let lastKnownPayment = null;
  let pageUnloading = false;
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

  function isOrderSettled(order) {
    if (!order) return false;
    if (order.order_status === 'rejected' || order.order_status === 'cancelled') return true;
    return order.order_status === 'completed' && order.payment_status === 'paid';
  }

  function updateLiveIndicator(stateLabel, isLive) {
    if (!livePillEl || !liveTextEl) return;
    livePillEl.classList.toggle('is-live', Boolean(isLive));
    liveTextEl.textContent = stateLabel;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 3000);
  }

  function showError(title, message) {
    stopPollingFallback();
    teardownRealtime();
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
    const prevStatus = lastKnownStatus;
    const prevPayment = lastKnownPayment;
    currentOrder = order;
    lastKnownStatus = order.order_status;
    lastKnownPayment = order.payment_status;

    trackLoading.hidden = true;
    trackError.hidden = true;
    trackContent.hidden = false;

    orderNumberEl.textContent = order.order_number;
    const modeLabel = order.fulfillment_type === 'delivery' ? 'Home Delivery' : 'Pickup';
    orderMetaEl.textContent = `${modeLabel} · ${order.customer_first_name} (${order.customer_phone_masked}) · Placed ${formatIST(order.created_at)}`;

    const desc =
      order.status_description ||
      (order.order_status === 'ready' && order.fulfillment_type === 'delivery'
        ? 'Your order is packed and ready for dispatch.'
        : order.order_status === 'ready'
          ? 'Your order is ready for pickup at the counter!'
          : STATUS_DESCRIPTIONS[order.order_status] || '');
    if (statusDescEl) {
      statusDescEl.hidden = !desc;
      statusDescEl.textContent = desc;
    }

    statusBadgeEl.className = `status-badge status-badge--${order.order_status}`;
    statusBadgeEl.textContent = STATUS_LABELS[order.order_status] || order.order_status;

    // Progress stepper (Rejected & Cancelled use distinct alert banners instead)
    const steps = getStepsForOrder(order);
    const isRejected = order.order_status === 'rejected';
    const isCancelled = order.order_status === 'cancelled';
    const isTerminalBad = isRejected || isCancelled;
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
      terminalBannerEl.className = isCancelled ? 'track-alert track-alert--cancelled' : 'track-alert';
      terminalBannerEl.textContent = isRejected
        ? 'This order was rejected by the cafe. Please call +91 77355 66669 if you have questions.'
        : 'This order has been cancelled. Please call +91 77355 66669 if you need assistance.';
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

    // Authoritative timeline from database (newest first)
    const timeline = Array.isArray(order.timeline) ? order.timeline : [];
    const seenKeys = new Set();
    const dedupedTimeline = timeline.filter((entry) => {
      const key = entry.id || `${entry.status}|${entry.created_at}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });

    timelineEl.innerHTML = dedupedTimeline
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

    // Private post-delivery feedback card (ONLY when completed)
    if (feedbackSection) {
      if (order.order_status === 'completed') {
        feedbackSection.hidden = false;
        const alreadyDone = Boolean(order.feedback_submitted || feedbackSubmittedLocal);
        if (feedbackFormWrap) feedbackFormWrap.hidden = alreadyDone;
        if (feedbackDone) feedbackDone.hidden = !alreadyDone;
        if (window.location.hash === '#feedbackSection' && !scrolledToFeedback) {
          scrolledToFeedback = true;
          setTimeout(() => feedbackSection.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
        }
      } else {
        feedbackSection.hidden = true;
      }
    }

    // Notify customer when authoritative state changes (from either Realtime OR polling)
    if (prevStatus && prevStatus !== order.order_status) {
      showToast(`Status updated: ${STATUS_LABELS[order.order_status] || order.order_status}`);
    } else if (prevPayment && prevPayment !== order.payment_status) {
      showToast(`Payment updated: ${PAYMENT_STATUS_LABELS[order.payment_status] || order.payment_status}`);
    }

    if (isOrderSettled(order)) {
      stopPollingFallback();
      updateLiveIndicator('Order finalized', false);
    } else {
      // Keep polling fallback active while visible even when Realtime is connected!
      startPollingFallback();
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

    if (fetchInFlight) {
      pendingRefetch = true;
      return currentOrder;
    }

    fetchInFlight = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/track-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
        },
        body: JSON.stringify({ token: trackingToken }),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent || res.status === 410 || res.status === 404) {
          const title =
            res.status === 410
              ? 'Tracking link expired'
              : res.status === 404
                ? 'Order not found'
                : 'Unable to load order';
          showError(title, data.error || 'Please verify your tracking link or call the cafe.');
        }
        return null;
      }

      renderOrder(data);
      return data;
    } catch {
      if (!silent) {
        showError('Connection error', 'Could not reach the tracking service. Please try again.');
      } else if (!isRealtimeConnected && !isOrderSettled(currentOrder)) {
        updateLiveIndicator('Reconnecting…', false);
      }
      return null;
    } finally {
      clearTimeout(timeout);
      fetchInFlight = false;
      if (pendingRefetch && !pageUnloading) {
        pendingRefetch = false;
        fetchOrder({ silent: true });
      }
    }
  }

  function startPollingFallback() {
    if (pollTimer || pageUnloading || isOrderSettled(currentOrder)) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && !isOrderSettled(currentOrder)) {
        fetchOrder({ silent: true });
      }
    }, POLL_INTERVAL_MS);
  }

  function stopPollingFallback() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function teardownRealtime() {
    clearReconnectTimer();
    isSubscribing = false;
    isRealtimeConnected = false;
    if (realtimeSub && supabaseClient) {
      try {
        supabaseClient.removeChannel(realtimeSub);
      } catch {
        // Ignore teardown errors
      }
    }
    realtimeSub = null;
  }

  function scheduleReconnect() {
    if (pageUnloading || reconnectTimer || !activeChannelKey || isOrderSettled(currentOrder)) return;
    const delay = Math.min(30000, 2000 * Math.pow(2, reconnectAttempt));
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!pageUnloading && !isOrderSettled(currentOrder)) {
        teardownRealtime();
        subscribeRealtime(activeChannelKey);
      }
    }, delay);
  }

  function subscribeRealtime(channelKey) {
    if (!supabaseClient || !channelKey || realtimeSub || isSubscribing || pageUnloading) return;
    if (isOrderSettled(currentOrder)) return;

    activeChannelKey = channelKey;
    isSubscribing = true;
    const topic = `order:${channelKey}`;

    realtimeSub = supabaseClient
      .channel(topic, {
        config: {
          broadcast: { self: false },
          private: false,
        },
      })
      .on('broadcast', { event: 'status_update' }, (msg) => {
        if (!msg?.payload || !currentOrder) return;
        // Always fetch authoritative order + timeline from server (prevents drift & duplicates)
        fetchOrder({ silent: true });
      })
      .subscribe((status) => {
        isSubscribing = false;
        if (status === 'SUBSCRIBED') {
          isRealtimeConnected = true;
          reconnectAttempt = 0;
          clearReconnectTimer();
          if (!isOrderSettled(currentOrder)) {
            updateLiveIndicator('Live updates active', true);
            // Keep polling fallback active alongside Realtime while visible
            startPollingFallback();
          }
          // Immediately resync in case an update occurred while connecting
          if (currentOrder) fetchOrder({ silent: true });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          isRealtimeConnected = false;
          if (!isOrderSettled(currentOrder)) {
            updateLiveIndicator('Auto-refreshing every 12s', false);
            startPollingFallback();
            scheduleReconnect();
          }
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

  function renderFeedbackStars(rating) {
    if (!feedbackStars) return;
    feedbackStars.querySelectorAll('.star-btn').forEach((btn) => {
      const val = Number(btn.dataset.rating);
      const active = val <= rating;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(val === rating));
    });
    if (feedbackRatingLabel) {
      feedbackRatingLabel.textContent = RATING_TEXTS[rating] || 'Select a rating';
    }
  }

  if (feedbackStars) {
    feedbackStars.addEventListener('click', (e) => {
      const btn = e.target.closest('.star-btn');
      if (!btn) return;
      selectedRating = Number(btn.dataset.rating) || 0;
      renderFeedbackStars(selectedRating);
      if (feedbackError) feedbackError.hidden = true;
    });
  }

  if (feedbackComment && feedbackCharCount) {
    feedbackComment.addEventListener('input', () => {
      feedbackCharCount.textContent = `${feedbackComment.value.length} / 1000`;
    });
  }

  if (feedbackForm) {
    feedbackForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (feedbackError) feedbackError.hidden = true;

      if (selectedRating < 1 || selectedRating > 5) {
        if (feedbackError) {
          feedbackError.textContent = 'Please tap a star rating from 1 to 5 before sending.';
          feedbackError.hidden = false;
        }
        return;
      }

      if (!trackingToken || !SUPABASE_URL || !SUPABASE_KEY) return;
      submitFeedbackBtn.disabled = true;
      submitFeedbackBtn.textContent = 'Sending...';

      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/submit-feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_KEY,
          },
          body: JSON.stringify({
            token: trackingToken,
            rating: selectedRating,
            comment: feedbackComment ? feedbackComment.value.trim() : '',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (data.already_submitted) {
            feedbackSubmittedLocal = true;
            if (currentOrder) currentOrder.feedback_submitted = true;
            if (feedbackFormWrap) feedbackFormWrap.hidden = true;
            if (feedbackDone) feedbackDone.hidden = false;
            return;
          }
          throw new Error(data.error || 'Could not send feedback. Please try again.');
        }

        feedbackSubmittedLocal = true;
        if (currentOrder) currentOrder.feedback_submitted = true;
        if (feedbackFormWrap) feedbackFormWrap.hidden = true;
        if (feedbackDone) feedbackDone.hidden = false;
        showToast('Thank you for your private feedback!');
      } catch (err) {
        if (feedbackError) {
          feedbackError.textContent = err.message || 'Could not send feedback. Please try again.';
          feedbackError.hidden = false;
        }
      } finally {
        submitFeedbackBtn.disabled = false;
        submitFeedbackBtn.textContent = 'Submit Rating & Review';
      }
    });
  }

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    await fetchOrder({ silent: true });
    refreshBtn.disabled = false;
    showToast('Status refreshed');
  });

  const syncIfActive = () => {
    if (document.visibilityState === 'visible' && currentOrder) {
      fetchOrder({ silent: true });
      if (!isOrderSettled(currentOrder)) {
        startPollingFallback();
        if (!realtimeSub && activeChannelKey) {
          subscribeRealtime(activeChannelKey);
        }
      }
    }
  };

  document.addEventListener('visibilitychange', syncIfActive);
  window.addEventListener('focus', syncIfActive);
  window.addEventListener('online', () => {
    reconnectAttempt = 0;
    syncIfActive();
    if (!isRealtimeConnected && activeChannelKey && !isOrderSettled(currentOrder)) {
      teardownRealtime();
      subscribeRealtime(activeChannelKey);
    }
  });
  window.addEventListener('pageshow', (e) => {
    pageUnloading = false;
    if (e.persisted && currentOrder) {
      syncIfActive();
    }
  });
  window.addEventListener('pagehide', () => {
    pageUnloading = true;
    stopPollingFallback();
    teardownRealtime();
  });

  (async () => {
    const order = await fetchOrder();
    if (order && order.realtime_channel && !isOrderSettled(order)) {
      subscribeRealtime(order.realtime_channel);
    }
  })();
})();
