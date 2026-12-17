// Builds public/firebase-messaging-sw.js from the template, using the values in firebase-config.json.
// Runs automatically before "npm run dev" and "npm run build".
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('firebase-config.json', 'utf8'));
const config = {
  apiKey: cfg.apiKey,
  authDomain: cfg.authDomain,
  projectId: cfg.projectId,
  messagingSenderId: cfg.messagingSenderId,
  appId: cfg.appId,
};

const missing = Object.entries(config).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.warn(`make-sw: these values are missing in firebase-config.json: ${missing.join(', ')}. Reminders will not work until they are set.`);
}

mkdirSync('public', { recursive: true });
const template = readFileSync('scripts/firebase-messaging-sw.template.js', 'utf8');
writeFileSync('public/firebase-messaging-sw.js', template.replace('__FIREBASE_CONFIG__', JSON.stringify(config, null, 2)));
console.log('make-sw: wrote public/firebase-messaging-sw.js');
