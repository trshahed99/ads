/* Shahed Bond frontend controller
 * Compatible with the current app.py routes.
 * Production API: https://api.shahed.bond
 */
"use strict";

const API_BASE = "https://dream-vps-python.go.altare.global";
const $ = (id) => document.getElementById(id);

let socket = null;
let reconnectTimer = null;
let reconnectDelay = 2000;
let toastTimer = null;
let isLoggingOut = false;

function toast(message, type = "info") {
  const el = $("toast");
  if (!el) return console.log(message);
  el.textContent = String(message);
  el.dataset.type = type;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value ?? "";
}

function show(id) {
  $(id)?.classList.remove("hidden");
}

function hide(id) {
  $(id)?.classList.add("hidden");
}

function setButtonBusy(button, busy, busyText = "Please wait...") {
  if (!button) return;

  if (busy) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.disabled = false;

    if (button.dataset.originalText) {
      button.textContent = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  }
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response;

  try {
    response = await fetch(API_BASE + path, {
      ...options,
      headers,
      credentials: "include",
      cache: "no-store"
    });
  } catch {
    throw new Error(
      "API server unreachable. Check app.py and Cloudflare Tunnel."
    );
  }

  const contentType = response.headers.get("content-type") || "";
  let data;

  if (contentType.includes("application/json")) {
    data = await response.json().catch(() => ({}));
  } else {
    data = await response.text().catch(() => "");
  }

  if (!response.ok) {
    const message =
      (data && typeof data === "object" &&
        (data.detail || data.message)) ||
      (typeof data === "string" && data) ||
      `Request failed (HTTP ${response.status})`;

    throw new Error(message);
  }

  return data;
}

function addEvent(message) {
  const container = $("events");
  if (!container) return;

  if (container.textContent.trim() === "No events yet.") {
    container.textContent = "";
  }

  const item = document.createElement("div");
  item.className = "event";

  item.textContent =
    `${new Date().toLocaleTimeString()} — ${String(message)}`;

  container.prepend(item);

  while (container.children.length > 50) {
    container.removeChild(container.lastElementChild);
  }
}

function setApiState(online, message) {
  const el = $("apiState");
  if (!el) return;

  el.textContent =
    message || (online ? "API connected" : "API disconnected");

  el.dataset.state = online ? "online" : "offline";
}

function updateTelegramStatus(status) {
  const connected = Boolean(status?.telegram?.connected);

  setText(
    "tgStatus",
    connected ? "Connected" : "Not connected"
  );
}

async function refreshStatus() {
  const status = await api("/api/status");

  updateTelegramStatus(status);
  setApiState(true, "API connected");

  return status;
}

function scheduleReconnect() {
  if (isLoggingOut || reconnectTimer) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, reconnectDelay);

  reconnectDelay = Math.min(reconnectDelay * 2, 30000);
}

function connectWebSocket() {
  if (
    isLoggingOut ||
    socket?.readyState === WebSocket.OPEN ||
    socket?.readyState === WebSocket.CONNECTING
  ) {
    return;
  }

  clearTimeout(reconnectTimer);

  const wsBase = API_BASE
    .replace(/^https:/, "wss:")
    .replace(/^http:/, "ws:");

  try {
    socket = new WebSocket(wsBase + "/ws/events");
  } catch {
    scheduleReconnect();
    return;
  }

  socket.addEventListener("open", () => {
    reconnectDelay = 2000;
    addEvent("Live connection established.");
  });

  socket.addEventListener("message", (event) => {
    try {
      const payload = JSON.parse(event.data);
      addEvent(payload.message || "Backend event received.");
    } catch {
      addEvent("Backend event received.");
    }
  });

  socket.addEventListener("close", (event) => {
    socket = null;

    if (event.code === 4401) {
      addEvent("Live events require Google sign-in.");
      return;
    }

    scheduleReconnect();
  });

  socket.addEventListener("error", () => {
    addEvent("Live connection error.");
  });
}

function showDashboard(user) {
  hide("login");
  show("dashboard");
  show("logout");

  const displayName =
    user?.name || user?.email || "there";

  setText("name", displayName);

  setText(
    "avatar",
    displayName.trim().charAt(0).toUpperCase() || "S"
  );

  isLoggingOut = false;

  connectWebSocket();

  refreshStatus().catch((error) => {
    toast(error.message, "error");
  });

  addEvent("Signed in successfully.");
}

async function checkExistingLogin() {
  try {
    const health = await fetch(API_BASE + "/health", {
      cache: "no-store"
    });

    if (!health.ok) {
      throw new Error("Backend health check failed.");
    }

    setApiState(true, "API reachable");

    const result = await api("/api/me");

    if (result.authenticated && result.user) {
      showDashboard(result.user);
    } else {
      hide("dashboard");
      hide("logout");
      show("login");
    }

  } catch (error) {
    setApiState(false, "API disconnected");

    hide("dashboard");
    hide("logout");
    show("login");

    toast(error.message, "error");
  }
}

function bindClick(id, handler) {
  const element = $(id);

  if (!element) {
    console.warn(`Missing HTML element: #${id}`);
    return;
  }

  element.addEventListener("click", async (event) => {
    event.preventDefault();

    try {
      await handler(element);
    } catch (error) {
      toast(
        error.message || "Something went wrong.",
        "error"
      );
    }
  });
}

function value(id) {
  return $(id)?.value?.trim() || "";
}

// GOOGLE LOGIN
bindClick("google", () => {
  window.location.assign(
    API_BASE + "/api/auth/google"
  );
});

// LOGOUT
bindClick("logout", async (button) => {
  isLoggingOut = true;

  setButtonBusy(button, true, "Signing out...");

  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  try {
    await api("/api/auth/logout", {
      method: "POST"
    });

  } finally {
    if (socket) {
      socket.close(1000, "User logged out");
    }

    socket = null;

    hide("dashboard");
    hide("logout");
    show("login");

    setButtonBusy(button, false);

    toast("Signed out.");
  }
});

// TELEGRAM REQUEST LOGIN CODE
bindClick("tgRequest", async (button) => {
  const phone = value("tgPhone");

  if (!phone) {
    throw new Error(
      "Enter your Telegram phone number with country code."
    );
  }

  setButtonBusy(button, true, "Requesting code...");

  try {
    const result = await api(
      "/api/telegram/request-code",
      {
        method: "POST",
        body: JSON.stringify({ phone })
      }
    );

    show("tgVerify");

    toast(
      result.message || "Telegram login code requested."
    );

    addEvent("Telegram login code requested.");

  } finally {
    setButtonBusy(button, false);
  }
});

// TELEGRAM VERIFY CODE
bindClick("tgConfirm", async (button) => {
  const phone = value("tgPhone");
  const code = value("tgCode");
  const password = $("tg2fa")?.value || "";

  if (!phone) {
    throw new Error("Enter your Telegram phone number.");
  }

  if (!code) {
    throw new Error("Enter the Telegram login code.");
  }

  setButtonBusy(button, true, "Verifying...");

  try {
    const result = await api(
      "/api/telegram/verify-code",
      {
        method: "POST",
        body: JSON.stringify({
          phone,
          code,
          password
        })
      }
    );

    toast(result.message || "Telegram connected.");

    addEvent("Telegram account connected.");

    if ($("tgCode")) {
      $("tgCode").value = "";
    }

    if ($("tg2fa")) {
      $("tg2fa").value = "";
    }

    await refreshStatus();

  } finally {
    setButtonBusy(button, false);
  }
});

// SAVE SOCKS5 PROXY
async function saveProxy(platform, button) {
  const prefix =
    platform === "telegram" ? "tg" : "wa";

  const host = value(prefix + "Host");
  const portText = value(prefix + "Port");
  const username = value(prefix + "User");
  const password = $(prefix + "Pass")?.value || "";

  const port = Number(portText);

  if (!host) {
    throw new Error("Enter the SOCKS5 proxy host or IP.");
  }

  if (
    !portText ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error(
      "Enter a valid proxy port (1–65535)."
    );
  }

  setButtonBusy(button, true, "Saving proxy...");

  try {
    const result = await api(
      "/api/proxy/" + platform,
      {
        method: "PUT",
        body: JSON.stringify({
          host,
          port,
          username,
          password
        })
      }
    );

    if ($(prefix + "Pass")) {
      $(prefix + "Pass").value = "";
    }

    toast(result.message || "Proxy saved.");

    addEvent(
      platform + " SOCKS5 proxy settings saved."
    );

  } finally {
    setButtonBusy(button, false);
  }
}

// PROXY BUTTONS
bindClick("saveTg", (button) => {
  return saveProxy("telegram", button);
});

bindClick("saveWa", (button) => {
  return saveProxy("whatsapp", button);
});

// OPTIONAL TELEGRAM DISCONNECT BUTTON
if ($("tgDisconnect")) {
  bindClick("tgDisconnect", async (button) => {
    setButtonBusy(button, true, "Disconnecting...");

    try {
      const result = await api(
        "/api/telegram/disconnect",
        { method: "POST" }
      );

      toast(result.message || "Telegram disconnected.");

      addEvent("Telegram account disconnected.");

      await refreshStatus();

    } finally {
      setButtonBusy(button, false);
    }
  });
}

// AUTO REFRESH STATUS EVERY 30 SECONDS
setInterval(() => {
  if (
    $("dashboard") &&
    !$("dashboard").classList.contains("hidden")
  ) {
    refreshStatus().catch(() => {});
  }
}, 30000);

// INTERNET ONLINE
window.addEventListener("online", () => {
  addEvent("Browser network is online.");

  if (
    $("dashboard") &&
    !$("dashboard").classList.contains("hidden")
  ) {
    connectWebSocket();
    refreshStatus().catch(() => {});
  }
});

// INTERNET OFFLINE
window.addEventListener("offline", () => {
  addEvent("Browser network is offline.");

  setApiState(false, "No internet connection");
});

// TAB VISIBILITY CHANGE
document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    $("dashboard") &&
    !$("dashboard").classList.contains("hidden")
  ) {
    refreshStatus().catch(() => {});
    connectWebSocket();
  }
});

// START APPLICATION
checkExistingLogin();
