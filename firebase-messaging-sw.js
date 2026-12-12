importScripts("https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js");

const CACHE_NAME = "command-center-shell-vBUILD_VERSION";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/base.css?v=BUILD_VERSION",
  "./css/components.css?v=BUILD_VERSION",
  "./css/tasks-modals.css?v=BUILD_VERSION",
  "./js/config.js?v=BUILD_VERSION",
  "./js/state.js?v=BUILD_VERSION",
  "./js/calendar.js?v=BUILD_VERSION",
  "./js/sync.js?v=BUILD_VERSION",
  "./js/push.js?v=BUILD_VERSION",
  "./js/ai-vision.js?v=BUILD_VERSION",
  "./js/capture.js?v=BUILD_VERSION",
  "./js/media.js?v=BUILD_VERSION",
  "./js/tasks.js?v=BUILD_VERSION",
  "./js/auth-team.js?v=BUILD_VERSION",
  "./js/render.js?v=BUILD_VERSION"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((cached) => cached || caches.match("./index.html")))
  );
});

const FIREBASE_WEB_CONFIG = PLACEHOLDER_FIREBASE_WEB_CONFIG;

if (FIREBASE_WEB_CONFIG && FIREBASE_WEB_CONFIG.projectId) {
  firebase.initializeApp(FIREBASE_WEB_CONFIG);
  const messaging = firebase.messaging();

  // Only manually show if payload has no top-level notification (prevents duplicate alerts on iOS/Android)
  messaging.onBackgroundMessage((payload) => {
    if (payload && payload.notification) return;
    const data = (payload && payload.data) || {};
    self.registration.showNotification(data.title || "Command Center", {
      body: data.body || "You have a new task update.",
      tag: data.notifId || undefined
    });
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow("./");
    })
  );
});
