// Service worker: shows reminders when the Clockwise tab is closed.
// Do not edit public/firebase-messaging-sw.js by hand. scripts/make-sw.mjs writes it
// from this template and the values in firebase-config.json every time you run dev or build.
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp(__FIREBASE_CONFIG__);

const messaging = firebase.messaging();

// Messages with a "notification" payload are shown by the browser. This handler only adds a fallback.
messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'Clockwise';
  self.registration.showNotification(title, {
    body: payload.notification?.body || '',
    icon: '/favicon.ico',
  });
});
