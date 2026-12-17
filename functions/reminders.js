import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { defineString } from 'firebase-functions/params';

// Where a tap on the notification opens. Change the default if you move to your own domain.
const APP_URL = defineString('APP_URL', { default: 'https://clockwise-a8d7c.web.app/' });

const REGION = 'europe-west1';
const LEAD_TYPES = ['work', 'study', 'commute', 'workout', 'chores', 'other']; // these get the "lead time" reminder
const DAY_CODES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const HOOKS = {
  work: ['Your shift is calling. Make it a great one.', 'Clock in and own the next few hours.'],
  sleep: ['Lights down. Your future self says thank you.', 'Wind down now and wake up unstoppable.'],
  wake: ['Rise and shine. Today is yours to shape.', 'Good morning, champion. Let’s get moving.'],
  meal: ['Hungry for something good? Your window just opened.', 'Fuel up. Your body will thank you.'],
  workout: ['Your body was built to move. Let’s go.', 'Twenty minutes is all it takes to win today.'],
  other: ['Your next move is ready. Go make it count.'],
};

const toMin = (t) => {
  const [h, m] = String(t || '').split(':').map(Number);
  return Number.isNaN(h) || Number.isNaN(m) ? null : h * 60 + m;
};
const pick = (list, seed) => list[Math.abs(seed) % list.length];

// Current day (0 = Monday), minutes since midnight and a date key, in the user's own timezone.
function nowIn(tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return {
    dayIndex: DAY_CODES.indexOf(parts.weekday),
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

// Same rules as the prototype: work/study/etc. get a lead time, sleep gets a 30-minute wind-down, plus a wake-up reminder.
function dueItems(day, lead) {
  const out = [];
  for (const act of day.acts || []) {
    if (!act.on || !act.remind) continue;
    const exact = toMin(act.remindAt);
    const start = toMin(act.start);
    let t;
    if (exact !== null) t = exact;
    else if (act.type === 'sleep') { if (start === null) continue; t = start - 30; }
    else { if (start === null) continue; t = LEAD_TYPES.includes(act.type) ? start - lead : start; }
    const kind = act.type === 'sleep' ? 'sleep' : act.type;
    out.push({ t: (t + 1440) % 1440, key: `${act.type}-${act.label}-${act.start}`, title: act.label || 'Reminder', body: pick(HOOKS[kind] || HOOKS.other, t) });
    if (act.type === 'sleep' && toMin(act.end) !== null) {
      out.push({ t: toMin(act.end), key: `wake-${act.end}`, title: 'Wake up', body: pick(HOOKS.wake, toMin(act.end)) });
    }
  }
  return out;
}

function inQuiet(t, quiet, group) {
  if (!quiet?.on) return false;
  if (quiet.exempt && (group === 'work' || group === 'sleep')) return false;
  const s = toMin(quiet.start), e = toMin(quiet.end);
  if (s === null || e === null) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

async function processUser(doc) {
  const u = doc.data();
  const { dayIndex, minutes, dateKey } = nowIn(u.tz || 'Europe/Paris');
  const day = (u.days || [])[dayIndex];
  if (!day || day.remind !== true) return;

  const due = dueItems(day, Number(u.lead ?? 30)).filter((i) => i.t === minutes && !inQuiet(i.t, u.quiet, i.key.split('-')[0]));
  for (const item of due) {
    const sentKey = `${dateKey}_${item.key}`.replace(/[^a-zA-Z0-9_]/g, '_');
    if (u.sent?.[sentKey]) continue; // never send the same reminder twice
    try {
      await getMessaging().send({
        token: u.fcmToken,
        notification: { title: item.title, body: item.body },
        webpush: { fcmOptions: { link: APP_URL.value() } },
      });
      await doc.ref.update({ [`sent.${sentKey}`]: FieldValue.serverTimestamp() });
    } catch (e) {
      // Token no longer valid (user uninstalled, cleared data): remove it so we stop trying.
      if (e.code === 'messaging/registration-token-not-registered') await doc.ref.update({ fcmToken: FieldValue.delete() });
    }
  }
}

// Runs every minute. Simple scan for the prototype; index and batch it before you have many users.
export const sendDueReminders = onSchedule(
  { schedule: 'every 1 minutes', region: REGION, timeZone: 'Etc/UTC' },
  async () => {
    const snap = await getFirestore().collection('users').where('fcmToken', '!=', null).get();
    await Promise.all(snap.docs.map((doc) => processUser(doc).catch((e) => console.error('reminder error', doc.id, e))));
  }
);
