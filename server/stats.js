// Rafan stats: aggregate counts only. No names, messages or personal data.
const DAY_MS = 24 * 60 * 60 * 1000;

// Record when a user was last seen. Call on every authenticated request.
function touch(store, userId, now = Date.now()) {
  const d = store && store.users ? store.users[userId] : null;
  if (d) d.lastSeen = now;
}

function summary(store, now = Date.now()) {
  const users = Object.values(store.users);
  const activeWithin = (days) =>
    users.filter((d) => d.lastSeen && now - d.lastSeen <= days * DAY_MS).length;

  return {
    totalUsers: users.length,
    activeLast24h: activeWithin(1),
    activeLast7d: activeWithin(7),
    activeLast30d: activeWithin(30),
    totalMemories: users.reduce((n, d) => n + (d.memories || []).length, 0),
    totalReminders: users.reduce((n, d) => n + (d.reminders || []).length, 0),
    generatedAt: new Date(now).toISOString(),
  };
}

module.exports = { touch, summary };
