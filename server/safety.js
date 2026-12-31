const SCAM = [
  /(?<![\p{L}\p{M}])(otp|ওটিপি|পিন নম্বর|pin code|পাসওয়ার্ড|password)(?![\p{L}\p{M}])/iu,
  /(bkash|বিকাশ|nagad|নগদ|rocket|রকেট).{0,40}(পাঠান|পাঠাও|send|transfer)/iu,
  /(টাকা|money|টপ আপ|top up).{0,30}(পাঠান|পাঠাও|send|জমা)/iu,
  /(লটারি|lottery|পুরস্কার|prize).{0,60}(জিতেছেন|জিতেছ|won|claim)/iu,
  /(অ্যাকাউন্ট|account).{0,30}(বন্ধ|blocked|suspend).{0,40}(এখনই|এখুনি|immediately|now)/iu,
  /(সবাইকে|সব কন্টাক্টে|all contacts|everyone).{0,40}(মেসেজ|message|পাঠান|send)/iu,
];
const WINDOW = 5 * 60 * 1000;
const LIMIT = 15;
const toolLog = new Map();

const scamScore = (t) => SCAM.reduce((n, p) => n + (p.test(t) ? 1 : 0), 0);

function checkMessage(text) {
  const s = scamScore(String(text || ""));
  if (s >= 2) return { level: "lock", reason: "scam_pattern_multiple" };
  if (s === 1) return { level: "warn", reason: "scam_pattern_single" };
  return null;
}

function checkToolBurst(userId, now = Date.now(), log = toolLog, count = 1) {
  count = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 1;
  const list = (log.get(userId) || []).filter((t) => t <= now && now - t < WINDOW);
  for (let i = 0; i < count; i++) list.push(now);
  log.set(userId, list);
  return list.length > LIMIT ? "tool_burst" : null;
}

function lockAccount(store, userId, reason) {
  const d = store && store.users ? store.users[userId] : null;
  if (!d) return;
  const nowIso = new Date().toISOString();
  d.status = { locked: true, reason, at: nowIso };
  d.reminders = (d.reminders || []).filter((r) => r.fired);
  if (!Array.isArray(d.notifications)) d.notifications = [];
  d.notifications.push({
    id: "lock",
    text: "আপনার Rafan অ্যাকাউন্ট নিরাপত্তার কারণে সাময়িকভাবে বন্ধ করা হয়েছে। সাহায্যের জন্য হেল্পলাইনে যোগাযোগ করুন।",
    at: nowIso,
  });
}

const isLocked = (store, userId) =>
  !!(store && store.users && store.users[userId] && store.users[userId].status && store.users[userId].status.locked);

const helplineInfo = () => ({
  phone: process.env.HELPLINE_PHONE || "",
  email: process.env.HELPLINE_EMAIL || "",
  hours: process.env.HELPLINE_HOURS || "",
});

module.exports = { checkMessage, checkToolBurst, lockAccount, isLocked, helplineInfo, scamScore };
