// Rafan safety: warns on single scam signals, locks only when several appear together.
// Unlock is never automatic. Only a human support agent can do it.

const SCAM_PATTERNS = [
  /\b(otp|ওটিপি|পিন নম্বর|pin code|পাসওয়ার্ড|password)\b/i,
  /(bkash|বিকাশ|nagad|নগদ|rocket|রকেট).{0,40}(পাঠান|পাঠাও|send|transfer)/i,
  /(টাকা|money|টপ আপ|top up).{0,30}(পাঠান|পাঠাও|send|জমা)/i,
  /(লটারি|lottery|পুরস্কার|prize).{0,60}(জিতেছেন|জিতেছ|won|claim)/i,
  /(অ্যাকাউন্ট|account).{0,30}(বন্ধ|blocked|suspend).{0,40}(এখনই|এখুনি|immediately|now)/i,
  /(সবাইকে|সব কন্টাক্টে|all contacts|everyone).{0,40}(মেসেজ|message|পাঠান|send)/i,
];

const ABUSE_WINDOW_MS = 5 * 60 * 1000;
const ABUSE_TOOL_LIMIT = 15;
const toolLog = new Map();

function scamScore(text) {
  return SCAM_PATTERNS.reduce((n, p) => n + (p.test(text) ? 1 : 0), 0);
}

// Returns { level: "lock" | "warn", reason } or null.
function checkMessage(text) {
  const score = scamScore(String(text || ""));
  if (score >= 2) return { level: "lock", reason: "scam_pattern_multiple" };
  if (score === 1) return { level: "warn", reason: "scam_pattern_single" };
  return null;
}

// Returns a lock reason if a burst of tool calls looks automated, otherwise null.
function checkToolBurst(userId, now = Date.now(), log = toolLog) {
  const list = (log.get(userId) || []).filter((t) => now - t < ABUSE_WINDOW_MS);
  list.push(now);
  log.set(userId, list);
  return list.length > ABUSE_TOOL_LIMIT ? "tool_burst" : null;
}

function lockAccount(store, userId, reason) {
  const d = store.users[userId];
  d.status = { locked: true, reason, at: new Date().toISOString() };
  d.reminders = d.reminders.filter((r) => r.fired);
  d.notifications.push({
    id: "lock",
    text: "আপনার Rafan অ্যাকাউন্ট নিরাপত্তার কারণে সাময়িকভাবে বন্ধ করা হয়েছে। সাহায্যের জন্য হেল্পলাইনে যোগাযোগ করুন।",
    at: new Date().toISOString(),
  });
}

function isLocked(store, userId) {
  const d = store.users[userId];
  return !!(d && d.status && d.status.locked);
}

function helplineInfo() {
  return {
    phone: process.env.HELPLINE_PHONE || "",
    email: process.env.HELPLINE_EMAIL || "",
    hours: process.env.HELPLINE_HOURS || "",
  };
}

module.exports = { checkMessage, checkToolBurst, lockAccount, isLocked, helplineInfo, scamScore };
