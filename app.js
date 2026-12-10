// config.js আগে লোড হতে হবে (API_BASE সেখান থেকে আসে)
// Session token JavaScript-এ রাখা হয় না, শুধু CSRF token মেমরিতে থাকে।
let csrfToken = null;

async function api(path, method = "GET") {
  const headers = {};
  if (method !== "GET") {
    headers["X-CSRF-Token"] = csrfToken || "";
  }
  return fetch(API_BASE + path, {
    method,
    headers,
    credentials: "include",
  });
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function formatRemaining(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h} ঘণ্টা ${m} মিনিট`;
}

/* ---------- Login page ---------- */
async function initLogin() {
  document.getElementById("googleLogin").href = API_BASE + "/api/auth/google";
  try {
    const res = await api("/api/auth/me");
    if (res.ok) {
      location.replace("dashboard.html");
    }
  } catch {
    setText("loginNote", "Backend এখন অফলাইন। লোকাল সার্ভার ও Cloudflare Tunnel চালু আছে কি না দেখুন।");
  }
}

/* ---------- Dashboard page ---------- */
async function initDashboard() {
  let res;
  try {
    res = await api("/api/auth/me");
  } catch {
    setText("sessionInfo", "Backend-এর সাথে সংযোগ হচ্ছে না।");
    return;
  }

  if (res.status === 401 || res.status === 403) {
    location.replace("index.html");
    return;
  }
  if (!res.ok) {
    setText("sessionInfo", "সেশন লোড করা যায়নি।");
    return;
  }

  const data = await res.json();
  csrfToken = data.csrf_token;

  const user = data.user;
  setText("greeting", `স্বাগতম, ${user.name || user.email}`);
  setText(
    "sessionInfo",
    `${user.email} · সেশন শেষ হবে ${formatRemaining(data.expires_in_seconds)} পরে`
  );

  if (user.picture && user.picture.startsWith("https://")) {
    document.getElementById("avatar").style.backgroundImage = `url("${user.picture}")`;
  }

  document.getElementById("logoutBtn").addEventListener("click", logout);
}

async function logout() {
  try {
    await api("/api/auth/logout", "POST");
  } catch {
    // নেটওয়ার্ক সমস্যা হলেও লগইন পেজে ফেরত যাবে
  }
  location.replace("index.html");
}

document.addEventListener("DOMContentLoaded", () => {
  const page = document.body.dataset.page;
  if (page === "login") initLogin();
  if (page === "dashboard") initDashboard();
});
