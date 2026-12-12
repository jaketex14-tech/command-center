/********************************************************************
 * UNIFIED PUSH NOTIFICATIONS (IOS/ANDROID PWA + NATIVE ANDROID APK)
 ********************************************************************/
let activePushToken = null;
let firebaseMessagingInstance = null;
let registeredSwPromise = null;

function hashTokenToKey(token) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const str = String(token || "");
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 2654435761) >>> 0;
  }
  return "tok_" + h1.toString(36) + "_" + h2.toString(36);
}

function getWebPushConfig() {
  const cfg = window.APP_CONFIG && window.APP_CONFIG.FIREBASE_WEB_CONFIG;
  if (!cfg || typeof cfg !== "object" || !cfg.projectId || !cfg.messagingSenderId) {
    return null;
  }
  return cfg;
}

function isPushActiveOnThisDevice() {
  return Boolean(activePushToken);
}

function registerUnifiedServiceWorker() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  if (location.protocol !== "https:" && location.hostname !== "localhost") {
    return Promise.resolve(null);
  }
  if (!registeredSwPromise) {
    registeredSwPromise = navigator.serviceWorker
      .register("./firebase-messaging-sw.js")
      .catch(function() { return null; });
  }
  return registeredSwPromise;
}

async function saveDeviceTokenToFirebase(userId, token, platform) {
  const dbUrl = getFirebaseUrl();
  if (!userId || !token || !dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) return false;

  const tokenKey = hashTokenToKey(token);
  try {
    const authToken = typeof getFirebaseAuthToken === "function" ? await getFirebaseAuthToken() : null;
    const url = dbUrl + "/command_center_push_tokens/" + encodeURIComponent(userId) + "/" + tokenKey + ".json" +
      (authToken ? ("?auth=" + encodeURIComponent(authToken)) : "");

    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: token,
        platform: platform || "web",
        updatedAt: Date.now()
      })
    });
    if (res.ok) {
      activePushToken = token;
      try { localStorage.setItem("cc_last_push_token", token); } catch (e) {}
      updatePushOptInBanner();
      return true;
    }
  } catch (e) {}
  return false;
}

async function removeCurrentDeviceToken(userId) {
  const dbUrl = getFirebaseUrl();
  const tok = activePushToken || localStorage.getItem("cc_last_push_token");
  activePushToken = null;
  try { localStorage.removeItem("cc_last_push_token"); } catch (e) {}

  if (!userId || !tok || !dbUrl || dbUrl.indexOf("PLACEHOLDER") !== -1) return;

  const tokenKey = hashTokenToKey(tok);
  try {
    const authToken = typeof getFirebaseAuthToken === "function" ? await getFirebaseAuthToken() : null;
    const url = dbUrl + "/command_center_push_tokens/" + encodeURIComponent(userId) + "/" + tokenKey + ".json" +
      (authToken ? ("?auth=" + encodeURIComponent(authToken)) : "");

    await fetch(url, { method: "DELETE" });
  } catch (e) {}
}

function getFirebaseMessagingInstance() {
  if (firebaseMessagingInstance) return firebaseMessagingInstance;
  const cfg = getWebPushConfig();
  if (!cfg || typeof firebase === "undefined" || !firebase.messaging) return null;

  try {
    if (typeof ensureFirebaseAppInitialized === "function") {
      ensureFirebaseAppInitialized();
    } else if (!firebase.apps || firebase.apps.length === 0) {
      firebase.initializeApp(cfg);
    }
    firebaseMessagingInstance = firebase.messaging();
    firebaseMessagingInstance.onMessage(function() {
      if (!rtdbActive) {
        pullStateFromCloud();
      }
    });
    return firebaseMessagingInstance;
  } catch (e) {
    return null;
  }
}

async function registerWebPushToken(userId, promptIfNeeded) {
  const cfg = getWebPushConfig();
  if (!cfg || !cfg.vapidKey) return false;
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return false;

  let perm = Notification.permission;
  if (perm === "default" && promptIfNeeded) {
    perm = await Notification.requestPermission();
  }
  if (perm !== "granted") {
    updatePushOptInBanner();
    return false;
  }

  const messaging = getFirebaseMessagingInstance();
  if (!messaging) return false;

  try {
    const reg = await registerUnifiedServiceWorker();
    if (!reg) return false;
    await navigator.serviceWorker.ready;
    const token = await messaging.getToken({
      vapidKey: cfg.vapidKey,
      serviceWorkerRegistration: reg
    });
    if (token) {
      const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
      return await saveDeviceTokenToFirebase(userId, token, isIos ? "ios-pwa" : "web-pwa");
    }
  } catch (err) {
    if (promptIfNeeded) {
      showBanner("Push Setup Issue", "Could not register push alerts on this browser. Make sure the app is installed to your Home Screen on iPhone.");
    }
  }
  return false;
}

async function enablePushNotificationsFromClick() {
  const user = getCurrentUser();
  if (!user) return;

  const btn = document.getElementById("btn-enable-push");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Enabling...";
  }

  try {
    const ok = await registerWebPushToken(user.id, true);
    if (ok) {
      showBanner("Push Alerts Enabled", "You will now receive instant alerts even when Command Center is closed.");
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Enable Push Alerts";
    }
  }
}

function updatePushOptInBanner() {
  const card = document.getElementById("push-optin-card");
  if (!card) return;

  const user = getCurrentUser();
  const isNativeApk = window.AndroidNative && typeof window.AndroidNative.getNativeFcmToken === "function";

  if (!user || isNativeApk || activePushToken || !getWebPushConfig()) {
    card.classList.add("hidden");
    return;
  }

  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    card.classList.add("hidden");
    return;
  }

  if (Notification.permission === "denied") {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
}

function syncNativeAndroidPushToken(userId, attempt) {
  if (!window.AndroidNative || typeof window.AndroidNative.getNativeFcmToken !== "function") return;
  const tok = window.AndroidNative.getNativeFcmToken();
  if (tok && String(tok).trim()) {
    const cleanTok = String(tok).trim();
    if (cleanTok !== activePushToken || cleanTok !== localStorage.getItem("cc_last_push_token")) {
      saveDeviceTokenToFirebase(userId, cleanTok, "android-apk");
    }
  } else if ((attempt || 0) < 8) {
    setTimeout(function() {
      syncNativeAndroidPushToken(userId, (attempt || 0) + 1);
    }, 1500);
  }
}

async function initPushForCurrentUser() {
  // Always register unified offline-capable Service Worker on web/PWA
  registerUnifiedServiceWorker();

  const user = getCurrentUser();
  if (!user) {
    updatePushOptInBanner();
    return;
  }

  // Path A: Native Android APK
  if (window.AndroidNative && typeof window.AndroidNative.getNativeFcmToken === "function") {
    syncNativeAndroidPushToken(user.id, 0);
    updatePushOptInBanner();
    return;
  }

  // Path B: iOS / Android / Desktop PWA
  if ("Notification" in window && Notification.permission === "granted") {
    await registerWebPushToken(user.id, false);
  }
  updatePushOptInBanner();
}

// Re-sync native Android FCM token if rotated while app was in background
document.addEventListener("visibilitychange", function() {
  if (!document.hidden) {
    const user = getCurrentUser();
    if (user && window.AndroidNative && typeof window.AndroidNative.getNativeFcmToken === "function") {
      syncNativeAndroidPushToken(user.id, 0);
    }
  }
});
