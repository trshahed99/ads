(() => {
  'use strict';

  /* ==========================================================
     1) CONFIG
     ========================================================== */
  const CONFIG = {
    adminId: 8853172010,        // Telegram ID that sees the Admin tab (the server checks it again)
    apiUrl: '',                 // '' = same server that serves this page, or 'https://your-server.com'
    monetag: {
      zoneId: '12433952',
      inApp: { frequency: 3, capping: 0.5, interval: 30, timeout: 10 } // auto ads, no reward
    },
    giga: { projectId: '9519' },
    defaults: { monetag: true, monetag_pop: true, giga: true, monetag_inapp: false },
    debug: true,                // shows the real error reason (set false when live)
    cooldownMs: 3000,
    adTimeoutMs: 180000,
    historyLimit: 15,
    storageKey: 'ad_rewards_v1'
  };

  /* ==========================================================
     2) Helpers
     ========================================================== */
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function haptic(type) {
    try { if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(type); } catch (e) { /* ignore */ }
  }

  function describeError(err) {
    if (!err) return 'unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return err.message;
    try { return JSON.stringify(err); } catch (e) { return String(err); }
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

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), ms);
      promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  }

  /* ==========================================================
     3) Telegram + user
     ========================================================== */
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#0A0E1F'); tg.setBackgroundColor('#0A0E1F'); } catch (e) { /* old Telegram */ }
  }
  const user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;
  const displayName = user ? [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Guest' : 'Guest';
  const isAdmin = Boolean(user) && Number(user.id) === CONFIG.adminId;

  /* ==========================================================
     4) Ad types (add or edit rewards here)
     ========================================================== */
  const monetagFn = () => {
    const fn = window['show_' + CONFIG.monetag.zoneId];
    if (typeof fn !== 'function') throw new Error('not-ready');
    return fn;
  };

  const AD_TYPES = [
    { id: 'monetag', network: 'monetag', name: 'Monetag', desc: 'Rewarded interstitial',
      badge: 'M', tint: '34, 211, 197', reward: 10, show: () => monetagFn()() },
    { id: 'monetag_pop', network: 'monetag', name: 'Monetag Popup', desc: 'Rewarded popup',
      badge: 'P', tint: '255, 159, 67', reward: 10, show: () => monetagFn()('pop') },
    { id: 'giga', network: 'giga', name: 'Giga.pub', desc: 'Rewarded ad',
      badge: 'G', tint: '123, 97, 255', reward: 10,
      show: () => {
        if (typeof window.showGiga !== 'function') throw new Error('not-ready');
        return window.showGiga();
      } },
    { id: 'monetag_inapp', network: 'monetag', name: 'Monetag In-App', desc: 'Automatic ads between screens, no reward', auto: true }
  ];
  const REWARD_ADS = AD_TYPES.filter((a) => !a.auto);
  const nameOf = (id) => (AD_TYPES.find((a) => a.id === id) || { name: id }).name;

  const NETWORKS = {
    monetag: () => {
      const id = CONFIG.monetag.zoneId;
      return loadScript('https://libtl.com/sdk.js', { 'data-zone': id, 'data-sdk': 'show_' + id });
    },
    giga: () => loadScript('https://ad.gigapub.tech/script?id=' + encodeURIComponent(CONFIG.giga.projectId))
  };

  function isConfigured(network) {
    const id = network === 'monetag' ? CONFIG.monetag.zoneId : CONFIG.giga.projectId;
    return Boolean(id) && !/^YOUR_/.test(id);
  }

  const loading = {};
  function ensureLoaded(network) {
    if (!loading[network]) {
      loading[network] = NETWORKS[network]().catch((err) => { loading[network] = null; throw err; });
    }
    return loading[network];
  }

  /* ==========================================================
     5) Admin config (which ad types are on)
     ========================================================== */
  const apiBase = CONFIG.apiUrl.replace(/\/$/, '');
  let adConfig = { ...CONFIG.defaults };
  let serverOk = false;
  const isOn = (id) => adConfig[id] !== false;

  async function fetchConfig() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch(apiBase + '/api/config', { cache: 'no-store', signal: ctrl.signal });
      const j = await r.json();
      adConfig = { ...CONFIG.defaults, ...j.ads };
      serverOk = true;
    } catch (e) {
      serverOk = false;
    }
    clearTimeout(timer);
  }

  /* ==========================================================
     6) Storage (Telegram CloudStorage, localStorage fallback)
     ========================================================== */
  const cloud = tg && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9') ? tg.CloudStorage : null;

  const Store = {
    readLocal() {
      try { return JSON.parse(localStorage.getItem(CONFIG.storageKey)); } catch (e) { return null; }
    },
    load() {
      return new Promise((resolve) => {
        if (!cloud) return resolve(this.readLocal());
        cloud.getItem(CONFIG.storageKey, (err, value) => {
          if (err || !value) return resolve(this.readLocal());
          try { resolve(JSON.parse(value)); } catch (e) { resolve(this.readLocal()); }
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
    const watched = {};
    REWARD_ADS.forEach((a) => { watched[a.id] = Number((data.watched || {})[a.id]) || 0; });
    return {
      coins: Number(data.coins) || 0,
      watched,
      history: Array.isArray(data.history) ? data.history.slice(0, CONFIG.historyLimit) : []
    };
  }

  let state = normalize(null);
  let busy = false;

  /* ==========================================================
     7) UI
     ========================================================== */
  const el = {
    balance: $('#balance'), status: $('#status'), noAds: $('#no-ads'), adList: $('#ad-list'),
    toast: $('#toast'), greeting: $('#greeting'), avatar: $('#avatar'),
    pName: $('#p-name'), pUser: $('#p-user'), pCoins: $('#p-coins'), pWatched: $('#p-watched'),
    split: $('#split'), history: $('#history'), historyCard: $('.history-card'),
    adminList: $('#admin-list'), adminSave: $('#admin-save'), adminStatus: $('#admin-status')
  };

  function setStatus(text, kind, target) {
    const node = target || el.status;
    node.textContent = text;
    node.classList.toggle('is-error', kind === 'error');
    node.classList.toggle('is-success', kind === 'success');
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
    el.balance.classList.remove('pulse');
    void el.balance.offsetWidth;
    el.balance.classList.add('pulse');
    const step = (now) => {
      const k = Math.min((now - start) / 700, 1);
      const eased = 1 - Math.pow(1 - k, 3);
      el.balance.textContent = fmt(Math.round(from + (target - from) * eased));
      if (k < 1) rafId = requestAnimationFrame(step);
      else shownBalance = target;
    };
    rafId = requestAnimationFrame(step);
  }

  function setButtonsDisabled(disabled, activeBtn) {
    $$('.ad-btn').forEach((btn) => {
      btn.disabled = disabled;
      btn.classList.toggle('is-loading', disabled && btn === activeBtn);
    });
  }

  function renderAds() {
    el.adList.textContent = '';
    const visible = REWARD_ADS.filter((a) => isOn(a.id));
    visible.forEach((ad) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ad-btn';
      btn.style.setProperty('--tint', ad.tint);
      btn.disabled = busy;
      btn.innerHTML =
        '<span class="ad-badge" aria-hidden="true">' + ad.badge + '</span>' +
        '<span class="ad-info"><span class="ad-name">' + ad.name + '</span>' +
        '<span class="ad-sub">Watch an ad, earn ' + ad.reward + ' coins</span></span>' +
        '<span class="ad-go" aria-hidden="true"><svg class="play" viewBox="0 0 24 24" focusable="false">' +
        '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>' +
        '<span class="spinner"></span></span>';
      btn.addEventListener('click', () => onWatch(ad, btn));
      el.adList.appendChild(btn);
    });
    el.noAds.hidden = visible.length > 0;
    el.status.hidden = visible.length === 0;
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
      name.textContent = nameOf(item.p);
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
    const total = REWARD_ADS.reduce((sum, a) => sum + (state.watched[a.id] || 0), 0);
    el.pCoins.textContent = fmt(state.coins);
    el.pWatched.textContent = fmt(total);
    el.split.textContent = '';
    REWARD_ADS.forEach((ad) => {
      const row = document.createElement('div');
      row.className = 'split-row';
      const dot = document.createElement('span');
      dot.className = 'dot dot-' + ad.id;
      const name = document.createElement('span');
      name.className = 'split-name';
      name.textContent = ad.name;
      const count = document.createElement('span');
      count.className = 'split-count';
      count.textContent = fmt(state.watched[ad.id] || 0);
      row.append(dot, name, count);
      el.split.appendChild(row);
    });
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

  /* ---------- Admin screen ---------- */
  let draft = {};

  function renderAdmin() {
    draft = { ...CONFIG.defaults, ...adConfig };
    el.adminList.textContent = '';
    AD_TYPES.forEach((ad) => {
      const li = document.createElement('li');
      li.className = 'admin-item';
      const text = document.createElement('span');
      text.className = 'admin-text';
      const name = document.createElement('span');
      name.className = 'admin-name';
      name.textContent = ad.name;
      const desc = document.createElement('span');
      desc.className = 'admin-desc';
      desc.textContent = ad.desc;
      text.append(name, desc);

      const sw = document.createElement('label');
      sw.className = 'switch';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = draft[ad.id] !== false;
      input.setAttribute('role', 'switch');
      input.setAttribute('aria-label', ad.name);
      input.addEventListener('change', () => { draft[ad.id] = input.checked; });
      const track = document.createElement('span');
      track.className = 'switch-track';
      sw.append(input, track);

      li.append(text, sw);
      el.adminList.appendChild(li);
    });
    setStatus(serverOk ? '' : 'Server not connected. Changes cannot be saved until the server is running.',
      serverOk ? '' : 'error', el.adminStatus);
  }

  async function saveAdmin() {
    const msg = (t, k) => setStatus(t, k, el.adminStatus);
    if (!tg || !tg.initData) return msg('Open the app inside Telegram to save.', 'error');
    el.adminSave.disabled = true;
    msg('Saving...');
    try {
      const r = await fetch(apiBase + '/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg.initData },
        body: JSON.stringify({ ads: draft })
      });
      if (r.status === 403) throw new Error('Only the admin can change this.');
      if (r.status === 401) throw new Error('Could not verify you. Reopen the app from Telegram and try again.');
      if (!r.ok) throw new Error('Server error ' + r.status);
      const j = await r.json();
      adConfig = { ...CONFIG.defaults, ...j.ads };
      serverOk = true;
      renderAds();
      msg('Saved. Users get the change when they open the app or the Earn tab.', 'success');
      haptic('success');
    } catch (e) {
      msg(describeError(e), 'error');
      haptic('error');
    }
    el.adminSave.disabled = false;
  }

  function showScreen(name) {
    $$('.screen').forEach((s) => s.classList.toggle('is-active', s.id === 'screen-' + name));
    $$('.nav-btn').forEach((b) => {
      const on = b.dataset.target === name;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (name === 'profile') renderProfileStats();
    if (name === 'admin') renderAdmin();
    if (name === 'earn') fetchConfig().then(renderAds);
    window.scrollTo({ top: 0 });
    try { if (tg && tg.HapticFeedback) tg.HapticFeedback.selectionChanged(); } catch (e) { /* ignore */ }
  }

  /* ==========================================================
     8) Rewards
     ========================================================== */
  function giveReward(ad) {
    state.coins += ad.reward;
    state.watched[ad.id] = (state.watched[ad.id] || 0) + 1;
    state.history = [{ p: ad.id, c: ad.reward, t: Date.now() }].concat(state.history).slice(0, CONFIG.historyLimit);
    Store.save(state);
    setBalance(state.coins, true);
    renderProfileStats();
    showToast('+' + ad.reward + ' coins');
    setStatus('+' + ad.reward + ' coins added to your balance.', 'success');
    haptic('success');
  }

  async function onWatch(ad, btn) {
    if (busy) return;
    if (!isOn(ad.id)) { renderAds(); return; }
    if (!isConfigured(ad.network)) {
      setStatus('Add your ' + ad.name + ' ID in script.js to turn this button on.', 'error');
      haptic('error');
      return;
    }

    busy = true;
    setButtonsDisabled(true, btn);
    setStatus('Loading ad...');

    let rewarded = false;
    try {
      await ensureLoaded(ad.network);
      await withTimeout(ad.show(), CONFIG.adTimeoutMs);
      giveReward(ad);
      rewarded = true;
    } catch (err) {
      console.warn('[ads] ' + ad.id + ' failed:', err);
      let msg = 'No ad available right now. Please try again in a moment.';
      if (CONFIG.debug) msg += ' [' + ad.id + ': ' + describeError(err) + ']';
      setStatus(msg, 'error');
      haptic('error');
    }

    if (rewarded) {
      for (let left = Math.ceil(CONFIG.cooldownMs / 1000); left > 0; left--) {
        setStatus('Next ad ready in ' + left + 's', 'success');
        await sleep(1000);
      }
    } else {
      await sleep(1200);
    }

    busy = false;
    setButtonsDisabled(false);
    if (rewarded) setStatus('Ready when you are.');
  }

  /* Automatic in-app ads (admin switch: monetag_inapp). Starts once per app open. */
  let inAppStarted = false;
  function maybeStartInApp() {
    if (inAppStarted || !isOn('monetag_inapp') || !isConfigured('monetag')) return;
    ensureLoaded('monetag').then(() => {
      Promise.resolve(monetagFn()({ type: 'inApp', inAppSettings: CONFIG.monetag.inApp })).catch(() => {});
      inAppStarted = true;
    }).catch(() => {});
  }

  /* ==========================================================
     9) Init
     ========================================================== */
  async function init() {
    state = normalize(await Store.load());
    shownBalance = state.coins;
    renderUser();
    setBalance(state.coins, false);
    renderProfileStats();

    $$('[data-target]').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.target)));
    el.adminSave.addEventListener('click', saveAdmin);
    if (isAdmin) $('.nav-btn[data-target="admin"]').hidden = false;

    await fetchConfig();
    renderAds();
    maybeStartInApp();
    REWARD_ADS.forEach((ad) => {
      if (isOn(ad.id) && isConfigured(ad.network)) ensureLoaded(ad.network).catch(() => {});
    });
  }

  init();
})();
