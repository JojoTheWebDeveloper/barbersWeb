// Robust main JS for Barber Shop
const $ = (id) => document.getElementById(id);

// Config - set your Firebase and Paystack keys here
const CONFIG = {
  firebase: {
    apiKey: "YOUR_API_KEY",
    authDomain: "YOUR_PROJECT.firebaseapp.com",
    databaseURL: "https://YOUR_PROJECT.firebaseio.com",
    projectId: "YOUR_PROJECT",
  },
  paystackKey: "YOUR_PAYSTACK_PUBLIC_KEY",
  defaultAmount: 5000, // in NGN
};

// Utilities
const safeText = (v) => (v == null ? "" : String(v));

let auth = null;
let db = null;
let confirmationResult = null;
let firebaseReady = false;
let dbEnabled = true;

function initFirebase() {
  try {
    if (!firebase || !firebase.initializeApp)
      throw new Error("Firebase SDK not loaded");
    // simple placeholder detection
    const cfg = CONFIG.firebase;
    firebase.initializeApp(cfg);
    auth = firebase.auth();
    try {
      db = firebase.database();
    } catch (e) {
      dbEnabled = false;
      console.warn("Realtime DB unavailable", e);
    }
    window.recaptchaVerifier = new firebase.auth.RecaptchaVerifier(
      "recaptcha",
      { size: "invisible" }
    );
    window.recaptchaVerifier.render().catch(() => {});
    firebaseReady = true;
    console.log("Firebase initialized");
  } catch (e) {
    console.warn("Firebase not initialized:", e.message);
    firebaseReady = false;
  }
}

// Auth handlers
async function emailLogin() {
  const email = safeText($("email").value).trim();
  const password = safeText($("password").value);
  if (!email || !password) {
    alert("Enter email and password");
    return;
  }
  if (!firebaseReady) {
    alert("Auth not available (Firebase not configured)");
    return;
  }
  try {
    await auth.signInWithEmailAndPassword(email, password);
    alert("Signed in");
  } catch (e) {
    // try signup for common flow
    try {
      await auth.createUserWithEmailAndPassword(email, password);
      alert("Account created and signed in");
    } catch (err) {
      alert("Auth error: " + err.message);
    }
  }
}

async function sendOTP() {
  const phoneVal = safeText($("phone").value).trim();
  if (!phoneVal) {
    alert("Enter phone number");
    return;
  }
  if (!firebaseReady) {
    alert("Phone auth not available (Firebase not configured)");
    return;
  }
  try {
    const appVerifier = window.recaptchaVerifier;
    const result = await auth.signInWithPhoneNumber(phoneVal, appVerifier);
    confirmationResult = result;
    alert("OTP sent");
  } catch (e) {
    console.error(e);
    alert("Error sending OTP: " + (e.message || e));
  }
}

async function verifyOTP() {
  const code = safeText($("otp").value).trim();
  if (!code || !confirmationResult) {
    alert("No OTP to verify");
    return;
  }
  try {
    await confirmationResult.confirm(code);
    alert("Phone verified");
  } catch (e) {
    console.error(e);
    alert("OTP verification failed");
  }
}

// Booking & payment
function book() {
  const user = auth && auth.currentUser && auth.currentUser.email;
  if (!user) {
    alert("Sign in first");
    return;
  }
  const service = safeText($("service").value);
  const date = safeText($("date").value);
  const time = safeText($("time").value);
  if (!service || !date || !time) {
    alert("Please select service, date and time");
    return;
  }

  const amountKobo = CONFIG.defaultAmount * 100;
  const payKey = CONFIG.paystackKey;

  if (!payKey || payKey.includes("YOUR_PAYSTACK")) {
    // simulate payment
    console.warn("Paystack key missing - simulating payment");
    const fakeRef = "SIM-" + Date.now();
    saveBooking(fakeRef, { service, date, time, amount: CONFIG.defaultAmount });
    return;
  }

  if (typeof PaystackPop === "undefined" || !PaystackPop.setup) {
    alert("Paystack library not loaded");
    return;
  }

  const handler = PaystackPop.setup({
    key: payKey,
    email: user,
    amount: amountKobo,
    callback: function (response) {
      saveBooking(response.reference, {
        service,
        date,
        time,
        amount: CONFIG.defaultAmount,
      });
    },
    onClose: function () {
      console.log("Payment closed");
    },
  });
  handler.openIframe();
}

function saveBooking(ref, override) {
  try {
    const booking = {
      user:
        (auth &&
          auth.currentUser &&
          (auth.currentUser.email || auth.currentUser.phoneNumber)) ||
        "guest",
      service: (override && override.service) || safeText($("service").value),
      date: (override && override.date) || safeText($("date").value),
      time: (override && override.time) || safeText($("time").value),
      amount: (override && override.amount) || CONFIG.defaultAmount,
      paymentRef: ref || "REF-" + Date.now(),
      timestamp: Date.now(),
    };
    if (db && db.ref && dbEnabled) {
      db.ref("bookings")
        .push(booking)
        .catch((e) => console.warn("DB push failed", e));
    } else {
      console.log("DB not configured, booking stored locally", booking);
    }
    generateReceipt(booking);
    triggerNotification(booking);
    alert("Booking saved");
  } catch (e) {
    console.error(e);
    alert("Failed to save booking");
  }
}

// Availability
function setAvailability() {
  const d = safeText($("availDate").value);
  const s = safeText($("availStatus").value);
  if (!d) {
    alert("Select date");
    return;
  }
  if (db && db.ref && dbEnabled) {
    db.ref("availability/" + d)
      .set(s)
      .catch((e) => console.warn("setAvailability failed", e));
  } else {
    alert("DB not configured; availability updated locally");
    // local reflect
    const el = $("calendar");
    el.innerHTML += `<div>${d}: ${s}</div>`;
  }
}

function renderAvailabilitySnapshot(snapshot) {
  const el = $("calendar");
  el.innerHTML = "";
  if (!snapshot) {
    el.innerHTML =
      '<div class="notice small">No availability information</div>';
    return;
  }
  snapshot.forEach((d) => (el.innerHTML += `<div>${d.key}: ${d.val()}</div>`));
}

// Admin and analytics
function loadAdmin() {
  if (!db || !db.ref || !dbEnabled) {
    $("adminBookings").innerText = "DB not configured";
    return;
  }
  db.ref("bookings").on("value", (snap) => {
    const arr = [];
    let rev = 0;
    $("adminBookings").innerHTML = "";
    snap.forEach((b) => {
      const v = b.val();
      arr.push(v);
      rev += Number(v.amount || 0);
      $(
        "adminBookings"
      ).innerHTML += `<div class=small>${v.user} - ${v.service} - ₦${v.amount}</div>`;
    });
    $("totalBookings").innerText = arr.length;
    $("revenue").innerText = rev;
    runAnalytics(arr);
    runFraudDetection(arr);
    runRetention(arr);
  });
}

function runAnalytics(bookings) {
  const svc = {};
  const hrs = {};
  bookings.forEach((b) => {
    svc[b.service] = (svc[b.service] || 0) + 1;
    if (b.time) {
      const h = b.time.split(":")[0];
      hrs[h] = (hrs[h] || 0) + 1;
    }
  });
  const top = Object.keys(svc).length
    ? Object.keys(svc).reduce((a, b) => (svc[a] > svc[b] ? a : b))
    : "-";
  const peak = Object.keys(hrs).length
    ? Object.keys(hrs).reduce((a, b) => (hrs[a] > hrs[b] ? a : b))
    : "";
  $("topService").innerText = top;
  $("peakHour").innerText = peak ? peak + ":00" : "-";
  const insights = $("aiInsights");
  insights.innerHTML = "";
  if (peak) insights.innerHTML += `<li>Increase staff at ${peak}:00</li>`;
  if (top && top !== "-") insights.innerHTML += `<li>Promote ${top}</li>`;
}

function runFraudDetection(bookings) {
  const map = {};
  let fraud = 0;
  bookings.forEach((b) => {
    map[b.user] = (map[b.user] || 0) + 1;
    if (map[b.user] > 3) fraud++;
  });
  $("fraudCount").innerText = fraud;
}

function runRetention(bookings) {
  const users = {};
  bookings.forEach((b) => (users[b.user] = (users[b.user] || 0) + 1));
  const el = $("retention");
  el.innerHTML = "";
  Object.keys(users).forEach((u) => {
    const score = Math.min(100, users[u] * 20);
    el.innerHTML += `<div class=small>${u}: ${score}%</div>`;
  });
}

// Receipt (PDF)
function generateReceipt(b) {
  try {
    if (!(window.jspdf && window.jspdf.jsPDF)) {
      console.warn("jspdf not loaded");
      return;
    }
    const { jsPDF } = window.jspdf;
    const d = new jsPDF();
    d.text("Barber Shop Receipt", 20, 20);
    d.text(`Customer: ${b.user}`, 20, 40);
    d.text(`Service: ${b.service}`, 20, 50);
    d.text(`Date: ${b.date} ${b.time}`, 20, 60);
    d.text(`Amount: ₦${b.amount}`, 20, 70);
    d.text(`Ref: ${b.paymentRef}`, 20, 80);
    d.save("receipt.pdf");
  } catch (e) {
    console.warn("Receipt generation failed", e);
  }
}

// Notifications hook
function triggerNotification(b) {
  console.log("Notify", b);
}

// Wire up UI events: elements in HTML use inline onclick attributes already, but ensure recaptcha visibility etc.
function initUI() {
  // Listen to auth state
  if (firebaseReady && auth) {
    auth.onAuthStateChanged((u) => {
      if (
        u &&
        (u.email === "admin@barbershop.com" ||
          (u.email && u.email.endsWith("@barbershop.com")))
      ) {
        $("admin").classList.remove("hidden");
        loadAdmin();
      }
    });
  }
  // Listen to availability snapshot
  if (db && db.ref && dbEnabled) {
    db.ref("availability").on("value", (snap) =>
      renderAvailabilitySnapshot(snap)
    );
  }
}

// Init
initFirebase();
window.addEventListener("DOMContentLoaded", () => {
  initUI();
});

// Expose functions for inline onclick handlers if still used in markup
window.emailLogin = emailLogin;
window.sendOTP = sendOTP;
window.verifyOTP = verifyOTP;
window.book = book;
window.setAvailability = setAvailability;
