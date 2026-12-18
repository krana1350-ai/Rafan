"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { checkMessage, checkToolBurst, isLocked, lockAccount, scamScore } = require("../server/safety");

test("detects Bengali OTP text without ASCII-only word boundaries", () => {
  assert.equal(scamScore("ওটিপি কাউকে বলবেন না"), 1);
  assert.deepEqual(checkMessage("ওটিপি কাউকে বলবেন না"), {
    level: "warn",
    reason: "scam_pattern_single",
  });
});

test("locks messages that combine independent scam indicators", () => {
  assert.deepEqual(checkMessage("লটারি জিতেছেন, টাকা পাঠান"), {
    level: "lock",
    reason: "scam_pattern_multiple",
  });
});

test("lockAccount handles partially initialized user records", () => {
  const store = { users: { alice: { reminders: [{ fired: false }, { fired: true }] } } };

  lockAccount(store, "alice", "scam_pattern_multiple");

  assert.equal(isLocked(store, "alice"), true);
  assert.deepEqual(store.users.alice.reminders, [{ fired: true }]);
  assert.equal(store.users.alice.notifications.length, 1);
  assert.equal(lockAccount(store, "missing", "reason"), undefined);
  assert.equal(isLocked(null, "alice"), false);
});

test("tool burst counts each invocation and expires old entries", () => {
  const log = new Map();
  for (let i = 0; i < 15; i++) assert.equal(checkToolBurst("alice", 1000, log), null);
  assert.equal(checkToolBurst("alice", 1000, log, 2), "tool_burst");
  assert.equal(checkToolBurst("alice", 1000 + 5 * 60 * 1000, log), null);
});
