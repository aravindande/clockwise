import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { createHash, randomInt } from 'node:crypto';

initializeApp();

const REGION = 'europe-west1'; // keep this equal to the region used in src/firebase.js
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
// Sender of the sign-in email. Change the default once your own domain is verified in Resend,
// or set FROM_EMAIL in functions/.env. Resend's test sender only delivers to your own Resend account email.
const FROM_ADDRESS = defineString('FROM_EMAIL', { default: 'Clockwise <onboarding@resend.dev>' });
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export { sendDueReminders } from './reminders.js';

const isEmail = (e) => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const emailId = (email) => createHash('sha256').update(email).digest('hex');
const codeHash = (email, code) => createHash('sha256').update(`${email}:${code}`).digest('hex');

// Step 1: create a 6-digit code, store only a hash of it, and email it.
export const sendEmailCode = onCall({ region: REGION, secrets: [RESEND_API_KEY] }, async (req) => {
  const email = String(req.data?.email || '').trim().toLowerCase();
  if (!isEmail(email)) throw new HttpsError('invalid-argument', 'Enter a valid email address.');

  // Rate limit: one code per email address per minute.
  const ref = getFirestore().collection('otpCodes').doc(emailId(email));
  const prev = await ref.get();
  if (prev.exists && prev.data().sentAt && prev.data().sentAt.toMillis() > Date.now() - 60 * 1000) {
    throw new HttpsError('resource-exhausted', 'Please wait a minute before asking for another code.');
  }

  const code = String(randomInt(100000, 1000000));
  await ref.set({
    hash: codeHash(email, code),
    expires: Timestamp.fromMillis(Date.now() + CODE_TTL_MS),
    sentAt: Timestamp.now(),
    attempts: 0,
  });

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY.value()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM_ADDRESS.value(),
      to: [email],
      subject: 'Your Clockwise sign-in code',
      html: `<p>Your code is <strong>${code}</strong>. It expires in 10 minutes.</p><p>If you did not ask for it, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) throw new HttpsError('internal', 'We could not send the code. Please try again.');
  return { ok: true };
});

// Step 2: check the code and return a Firebase sign-in token for that email's account.
export const verifyEmailCode = onCall({ region: REGION }, async (req) => {
  const email = String(req.data?.email || '').trim().toLowerCase();
  const code = String(req.data?.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) {
    throw new HttpsError('invalid-argument', 'Enter the 6-digit code.');
  }

  const ref = getFirestore().collection('otpCodes').doc(emailId(email));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Send a new code first.');
  const o = snap.data();

  if (o.expires.toMillis() < Date.now()) {
    await ref.delete();
    throw new HttpsError('deadline-exceeded', 'That code has expired. Send a new one.');
  }
  if (o.attempts >= MAX_ATTEMPTS) {
    await ref.delete();
    throw new HttpsError('resource-exhausted', 'Too many wrong codes. Send a new one.');
  }
  if (o.hash !== codeHash(email, code)) {
    await ref.update({ attempts: o.attempts + 1 });
    throw new HttpsError('permission-denied', 'That code is not right.');
  }

  await ref.delete(); // a code works only once

  // Same email as a Google account = same user, so the data is shared between both sign-in methods.
  const auth = getAuth();
  let user;
  try {
    user = await auth.getUserByEmail(email);
  } catch {
    user = await auth.createUser({ email });
  }
  const token = await auth.createCustomToken(user.uid);
  return { token };
});
