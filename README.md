# Clockwise: setup guide

The app is the Clockwise planner (all pages, animations and live wallpaper) in `index.html` and `src/app.js`, with Google sign-in and each user's week saved in Firestore.

This project includes:
- Google sign-in, with automatic sign-in for returning users on the same browser.
- Six-digit email-code sign-in as a fallback for non-Gmail addresses (one code per address per minute, expires in 10 minutes, five attempts).
- Each user's week stored in Firestore and synced live across devices.
- Reminder push notifications, sent by a function that runs every minute in each user's timezone, with quiet hours and no duplicates.
- Firestore security rules, so each user can read and write only their own data.

**Not included yet**
- Rate limiting per IP address. The one-minute limit is per email address only.

---

## Step 1. Install the tools (on your computer)
1. Install **Node.js 20** or newer from nodejs.org.
2. Install the Firebase command-line tool: `npm install -g firebase-tools`, then run `firebase login`.

## Step 2. Create the Firebase project
1. Open the Firebase console (console.firebase.google.com) and create a project, for example `clockwise-prod`.
2. **Upgrade to the Blaze (pay-as-you-go) plan.** The email and reminder functions need it. Set a budget alert of a few euros so costs can't surprise you.
3. **Authentication**: open *Build > Authentication > Sign-in method*, enable **Google**, and set a support email. Then open *Settings > Authorized domains* and add your domain (for example `yourdomain.com`).
4. **Firestore**: *Build > Firestore Database > Create database*. Choose a **European location** (for example `eur3` or `europe-west1`) and start in production mode.
5. **Web app**: *Project settings > General > Your apps > Add app > Web*. Copy the six values from the `firebaseConfig` object.
6. **Web push key**: *Project settings > Cloud Messaging > Web configuration > Generate key pair*. Copy the key.

## Step 3. Settings (already done for clockwise-a8d7c)
- `firebase-config.json` holds the Firebase web settings and the web push key. None of these are secrets.
- `.firebaserc` links this folder to the project `clockwise-a8d7c`.
- The reminder service worker (`public/firebase-messaging-sw.js`) is created from `firebase-config.json` each time you run `npm run dev` or `npm run build`.
- Email sender and app link have defaults in the functions code. Until your own domain is verified in Resend, the sender is Resend's test address, which only delivers to your own Resend account email.

## Step 4. Set up the email sender (Resend)
1. Create an account at resend.com and add your domain.
2. Add the DNS records Resend shows you (SPF, DKIM and DMARC) at your domain registrar. Wait until Resend shows the domain as verified. Gmail filters unverified senders into spam.
3. Create an API key in Resend. Store it in Firebase, not in any file:
   `firebase functions:secrets:set RESEND_API_KEY`

## Step 5. Install, run and deploy
```bash
npm install
cd functions && npm install && cd ..

npm run dev        # test locally at http://localhost:5173

firebase deploy --only firestore:rules   # security rules first
firebase deploy                          # functions, then hosting
npm run build && firebase deploy --only hosting   # if you deploy the site separately
```
The first `firebase deploy` may ask you to confirm the sender and app-URL values from `functions/.env`. Enter the same values.

## Step 6. Test before you invite anyone
Use two devices if you can (for example a computer and a phone).

**Sign-in**
- Google: sign in on both devices. Sign out and sign in again. The second sign-in should be quick.
- Email code: the email arrives within a minute, in the inbox and not in spam. A wrong code is refused. An expired code is refused. A code works only once. A second code request within a minute is refused.
- Same person, both methods: sign in with Gmail, then with the same address by email code. You should see the same week.

**Sync**
- Add an item on one device. It appears on the other without refreshing.

**Reminders**
- Click *Turn on reminders* and allow notifications.
- Add an item for a time two or three minutes ahead, with reminders set to yes for that day. Close the tab. The notification should appear on time.
- Check the reminder only arrives once.
- On an iPhone, push works only after you add the site to the Home Screen (iOS 16.4 or newer). Test this step on the installed site.

**Logs**
- Open *Firebase console > Functions* and check that `sendDueReminders` runs every minute with no errors.

**Sign out**
- Sign out and check that the week is no longer visible.

## Problems that come up often
- **"Notifications are not supported"**: the site must be opened over `https` (or `localhost`), and the browser must support push.
- **No reminder arrives**: check that `vapidKey` is set in `firebase-config.json` and that you ran `npm run build` after changing it.
- **Email code doesn't arrive**: check Resend's sending log, then the DNS records. If the sender address isn't on the verified domain, Resend rejects the email.
- **Deploy fails on `RESEND_API_KEY`**: run the `firebase functions:secrets:set` command from Step 4 first.
