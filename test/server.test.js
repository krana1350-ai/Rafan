"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRafan } = require("../server/rafan");

async function startServer(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rafan-test-"));
  const dataFile = path.join(directory, "store.json");
  const app = createRafan({
    dataFile,
    tokens: new Map([["user-token", "alice"]]),
    adminToken: "admin-token",
    publicDir: path.join(__dirname, "..", "www"),
    callModel: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "হ্যালো!" }] }),
    ...options,
  });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address();
  t.after(async () => {
    await new Promise((resolve, reject) => app.server.close((error) => error ? reject(error) : resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { app, base: `http://127.0.0.1:${address.port}` };
}

test("health, static UI, and API responses include security headers", async (t) => {
  const { base } = await startServer(t);
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.equal(health.headers.get("content-security-policy").includes("script-src 'self'"), true);

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Rafan-এ স্বাগতম/);
});

test("chat requires a valid user token and returns the model response", async (t) => {
  const { base } = await startServer(t);
  const unauthenticated = await fetch(`${base}/api/status`);
  assert.equal(unauthenticated.status, 401);

  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { Authorization: "Bearer user-token", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "হ্যালো" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: "হ্যালো!" });
});

test("invalid persisted JSON fails startup instead of silently discarding data", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rafan-corrupt-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dataFile = path.join(directory, "store.json");
  fs.writeFileSync(dataFile, "{invalid");

  assert.throws(
    () => createRafan({
      dataFile,
      tokens: new Map([["user-token", "alice"]]),
      adminToken: "admin-token",
      callModel: async () => ({ content: [] }),
    }),
    SyntaxError
  );
});
