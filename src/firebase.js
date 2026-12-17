import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';
import cfg from '../firebase-config.json';

// Firebase web settings live in firebase-config.json. None of these values are secrets.
// features.emailCode: show the email-code sign-in (needs the functions deployed on the Blaze plan).
// features.pushLive: hide the "being switched on" note once the reminder function is deployed.
const app = initializeApp({
  apiKey: cfg.apiKey,
  authDomain: cfg.authDomain,
  projectId: cfg.projectId,
  messagingSenderId: cfg.messagingSenderId,
  appId: cfg.appId,
});

export { app };
export const CFG = cfg;
export const VAPID_KEY = cfg.vapidKey;
export const auth = getAuth(app);
export const db = getFirestore(app);
// Must match REGION in functions/index.js.
export const fns = getFunctions(app, 'europe-west1');
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
