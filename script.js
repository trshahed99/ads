const toast = document.getElementById("toast");
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2400);
}

document.getElementById("themeButton").addEventListener("click", () => {
  document.body.classList.toggle("glow-mode");
  showToast(document.body.classList.contains("glow-mode")
    ? "Extra glow mode চালু হয়েছে ✨"
    : "আগের glass look ফিরিয়ে আনা হয়েছে");
});

document.getElementById("profileButton").addEventListener("click", () => {
  showToast("প্রোফাইল মেনু — এখানে নিজের অপশন যোগ করতে পারো");
});

document.getElementById("filterButton").addEventListener("click", () => {
  showToast("ডেমো: এখানে Today / This week / This month filter বসাতে পারো");
});

document.getElementById("learnButton").addEventListener("click", () => {
  document.getElementById("features").scrollIntoView({ behavior: "smooth" });
});

document.getElementById("viewAllButton").addEventListener("click", () => {
  showToast("এখানে সম্পূর্ণ activity history দেখানো যাবে");
});

document.getElementById("focusButton").addEventListener("click", () => {
  showToast("চলো, আজকের লক্ষ্যটা শেষ করি! 🚀");
});

// Gentle pointer-based tilt for desktop glass cards.
const cards = document.querySelectorAll(".tilt-card");
const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

if (canHover) {
  cards.forEach((card) => {
    card.addEventListener("pointermove", (event) => {
      const rect = card.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      card.style.transform = `perspective(900px) rotateX(${-y * 5}deg) rotateY(${x * 5}deg) translateY(-3px)`;
    });
    card.addEventListener("pointerleave", () => {
      card.style.transform = "";
    });
  });
}

// Animate the visitor number when the page loads.
const counter = document.querySelector("[data-count]");
if (counter) {
  const target = Number(counter.dataset.count);
  const duration = 1300;
  const start = performance.now();
  const tick = (now) => {
    const progress = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 4);
    counter.textContent = Math.round(target * eased).toLocaleString("en-US");
    if (progress < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
