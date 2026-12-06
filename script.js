(() => {
  'use strict';

  /* ==========================================================
     1) CONFIG - fill in your own IDs here
     ========================================================== */
  const CONFIG = {
    monetag: {
      zoneId: '12433952', // Monetag dashboard -> your Telegram Mini App -> zone ID
      reward: 10                      // coins per ad
    },
    giga: {
      projectId: '9519', // Giga.pub dashboard -> your project ID
      reward: 10
    },
    debug: true,             // shows the real error reason under the buttons (set false when live)
    cooldownMs: 3000,        // short pause after each ad (set 0 to remove)
    adTimeoutMs: 180000,     // unlock the buttons if an ad never answers
    historyLimit: 15,        // recent rewards kept in the profile
    storageKey: 'ad_rewards_v1'
  };

  const NAMES = { monetag: 'Monetag', giga: 'Giga.pub' };

  /* ==========================================================
     2) Helpers
     ========================================================== */
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function haptic(type) {
    try {
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(type);
    } catch (e) { /* ignore */ }
  }

  function isConfigured(platform) {
    const id = platform === 'monetag' ? CONFIG.monetag.zoneId : CONFIG.giga.projectId;
    return Boolean(id) && !/^YOUR_/.test(id);
  }

  function describeError(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return err.message;
    try {
      return JSON.stringify(err);
    } catch (e) {
      return String(err);
    }
  }

  function timeAgo(ts) {
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 60) return 'Just now';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' min ago';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' h ago';
    return Math.floor(h / 24) + ' d ago';
  }

  /* ==========================================================
     3) Telegram setup
     ========================================================== */
  if (tg) {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor('#0A0E1F');
      tg.setBackgroundColor('#0A0E1F');
    } catch (e) { /* older Telegram versions */ }
  }

  const user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;
  const displayName = user
    ? [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Guest'
    : 'Guest';

  /* ==========================================================
     4) Storage (Telegram CloudStorage, with localStorage fallback)
     ========================================================== */
  const cloud =
    tg && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')
      ? tg.CloudStorage
      : null;

  const Store = {
    readLocal() {
      try {
        return JSON.parse(localStorage.getItem(CONFIG.storageKey));
      } catch (e) {
        return null;
      }
    },
    load() {
      return new Promise((resolve) => {
        if (!cloud) return resolve(this.readLocal());
        cloud.getItem(CONFIG.storageKey, (err, value) => {
          if (err || !value) return resolve(this.readLocal());
          try {
            resolve(JSON.parse(value));
          } catch (e) {
            resolve(this.readLocal());
          }
        });
      });
    },
    save(data) {
      const json = JSON.stringify(data);
      try { localStorage.setItem(CONFIG.storageKey, json); } catch (e) { /* ignore */ }
      if (cloud) cloud.setItem(CONFIG.storageKey, json, () => {});
    }
  };

  function normalize(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const watched = data.watched || {};
    return {
      coins: Number(data.coins) || 0,
      watched: {
        monetag: Number(watched.monetag) || 0,
        giga: Number(watched.giga) || 0
      },
      history: Array.isArray(data.history) ? data.history.slice(0, CONFIG.historyLimit) : []
    };
  }

  let state = normalize(null);

  /* ==========================================================
     5) Ad networks
     ========================================================== */
  function loadScript(src, attrs) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      Object.keys(attrs || {}).forEach((k) => s.setAttribute(k, attrs[k]));
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('script-load-failed'));
      document.head.appendChild(s);
    });
  }

  const Ads = {
    monetag: {
      init() {
        const id = CONFIG.monetag.zoneId;
        return loadScript('https://libtl.com/sdk.js', {
          'data-zone': id,
          'data-sdk': 'show_' + id
        });
      },
      show() {
        // Monetag creates a global function named show_<zoneId>
        const fn = window['show_' + CONFIG.monetag.zoneId];
        if (typeof fn !== 'function') return Promise.reject(new Error('not-ready'));
        return fn();
      }
    },
    giga: {
      init() {
        return loadScript(
          'https://ad.gigapub.tech/script?id=' + encodeURIComponent(CONFIG.giga.projectId)
        );
      },
      show() {
        if (typeof window.showGiga !== 'function') return Promise.reject(new Error('not-ready'));
        return window.showGiga();
      }
    }
  };

  const loading = {};
  function ensureLoaded(platform) {
    if (!loading[platform]) {
      loading[platform] = Ads[platform].init().catch((err) => {
        loading[platform] = null; // allow a retry on the next tap
        throw err;
      });
    }
    return loading[platform];
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      promise.then(
        (v) => { clearTimeout(timer); resolve(v); },
        (e) => { clearTimeout(timer); reject(e); }
      );
    });
  }

  /* ==========================================================
     6) UI
     ========================================================== */
  const el = {
    balance: $('#balance'),
    status: $('#status'),
    toast: $('#toast'),
    greeting: $('#greeting'),
    avatar: $('#avatar'),
    pName: $('#p-name'),
    pUser: $('#p-user'),
    pCoins: $('#p-coins'),
    pWatched: $('#p-watched'),
    pMonetag: $('#p-monetag'),
    pGiga: $('#p-giga'),
    history: $('#history'),
    historyCard: $('.history-card')
  };
  const adButtons = $$('.ad-btn');

  function setStatus(text, kind) {
    el.status.textContent = text;
    el.status.classList.toggle('is-error', kind === 'error');
    el.status.classList.toggle('is-success', kind === 'success');
  }

  let toastTimer = null;
  function showToast(text) {
    el.toast.textContent = text;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1800);
  }

  let shownBalance = 0;
  let rafId = null;
  function setBalance(target, animate) {
    cancelAnimationFrame(rafId);
    if (!animate || reduceMotion) {
      shownBalance = target;
      el.balance.textContent = fmt(target);
      return;
    }
    const from = shownBalance;
    const start = performance.now();
    const duration = 700;
    el.balance.classList.remove('pulse');
    void el.balance.offsetWidth; // restart the pulse animation
    el.balance.classList.add('pulse');

    const step = (now) => {
      const k = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - k, 3);
      el.balance.textContent = fmt(Math.round(from + (target - from) * eased));
      if (k < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        shownBalance = target;
      }
    };
    rafId = requestAnimationFrame(step);
  }

  function renderHistory() {
    el.history.textContent = '';
    state.history.forEach((item) => {
      const li = document.createElement('li');
      li.className = 'history-item';

      const dot = document.createElement('span');
      dot.className = 'dot dot-' + item.p;

      const main = document.createElement('span');
      main.className = 'history-main';
      const name = document.createElement('span');
      name.className = 'history-name';
      name.textContent = NAMES[item.p] || item.p;
      const time = document.createElement('span');
      time.className = 'history-time';
      time.textContent = timeAgo(item.t);
      main.append(name, time);

      const amount = document.createElement('span');
      amount.className = 'history-amount';
      amount.textContent = '+' + fmt(item.c);

      li.append(dot, main, amount);
      el.history.appendChild(li);
    });
    el.historyCard.classList.toggle('is-empty', state.history.length === 0);
  }

  function renderProfileStats() {
    el.pCoins.textContent = fmt(state.coins);
    el.pWatched.textContent = fmt(state.watched.monetag + state.watched.giga);
    el.pMonetag.textContent = fmt(state.watched.monetag);
    el.pGiga.textContent = fmt(state.watched.giga);
    renderHistory();
  }

  function renderUser() {
    el.greeting.textContent = user ? 'Hi, ' + (user.first_name || displayName) : 'Hi there';
    el.pName.textContent = displayName;
    el.pUser.textContent = user && user.username ? '@' + user.username : '';

    el.avatar.textContent = '';
    const initial = displayName.trim().charAt(0).toUpperCase() || 'G';
    if (user && user.photo_url) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = user.photo_url;
      img.onerror = () => { el.avatar.textContent = initial; };
      el.avatar.appendChild(img);
    } else {
      el.avatar.textContent = initial;
    }
  }

  function setButtonsDisabled(disabled, activeBtn) {
    adButtons.forEach((btn) => {
      btn.disabled = disabled;
      btn.classList.toggle('is-loading', disabled && btn === activeBtn);
    });
  }

  function showScreen(name) {
    $$('.screen').forEach((s) => s.classList.toggle('is-active', s.id === 'screen-' + name));
    $$('.nav-btn').forEach((b) => {
      const on = b.dataset.target === name;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    if (name === 'profile') renderProfileStats();
    window.scrollTo({ top: 0 });
    try {
      if (tg && tg.HapticFeedback) tg.HapticFeedback.selectionChanged();
    } catch (e) { /* ignore */ }
  }

  /* ==========================================================
     7) Reward logic
     ========================================================== */
  function giveReward(platform) {
    const amount = CONFIG[platform].reward;
    state.coins += amount;
    state.watched[platform] += 1;
    state.history.unshift({ p: platform, c: amount, t: Date.now() });
    state.history = state.history.slice(0, CONFIG.historyLimit);
    Store.save(state);

    setBalance(state.coins, true);
    renderProfileStats();
    showToast('+' + amount + ' coins');
    setStatus('+' + amount + ' coins added to your balance.', 'success');
    haptic('success');
  }

  let busy = false;

  async function onWatch(platform, btn) {
    if (busy) return;

    if (!isConfigured(platform)) {
      setStatus('Add your ' + NAMES[platform] + ' ID in script.js to turn this button on.', 'error');
      haptic('error');
      return;
    }

    busy = true;
    setButtonsDisabled(true, btn);
    setStatus('Loading ad...');

    let rewarded = false;
    try {
      await ensureLoaded(platform);
      await withTimeout(Ads[platform].show(), CONFIG.adTimeoutMs);
      giveReward(platform);
      rewarded = true;
    } catch (err) {
      console.warn('[ads] ' + platform + ' failed:', err);
      let msg = 'No ad available right now. Please try again in a moment.';
      if (CONFIG.debug) msg += ' [' + platform + ': ' + describeError(err) + ']';
      setStatus(msg, 'error');
      haptic('error');
    }

    // Short cooldown so ads never overlap and double taps do nothing
    const wait = rewarded ? CONFIG.cooldownMs : 1200;
    for (let left = Math.ceil(wait / 1000); left > 0 && rewarded; left--) {
      setStatus('Next ad ready in ' + left + 's', 'success');
      await sleep(1000);
    }
    if (!rewarded) await sleep(wait);

    busy = false;
    setButtonsDisabled(false);
    if (rewarded) setStatus('Ready when you are.');
  }

  /* ==========================================================
     8) Init
     ========================================================== */
  async function init() {
    state = normalize(await Store.load());
    shownBalance = state.coins;

    renderUser();
    setBalance(state.coins, false);
    renderProfileStats();

    // Button captions
    Object.keys(NAMES).forEach((p) => {
      const sub = $('[data-sub="' + p + '"]');
      if (sub) sub.textContent = 'Watch an ad, earn ' + CONFIG[p].reward + ' coins';
    });

    // Events
    adButtons.forEach((btn) => {
      btn.addEventListener('click', () => onWatch(btn.dataset.platform, btn));
    });
    $$('[data-target]').forEach((b) => {
      b.addEventListener('click', () => showScreen(b.dataset.target));
    });

    // Preload ad SDKs in the background
    Object.keys(Ads).forEach((p) => {
      if (isConfigured(p)) ensureLoaded(p).catch(() => {});
    });
  }

  init();
})();
