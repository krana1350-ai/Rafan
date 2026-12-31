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
  const html = await page.text();
  assert.match(html, /Rafan-এ স্বাগতম/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);

  const manifest = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get("content-type"), /application\/manifest\+json/);
  assert.equal((await manifest.json()).icons[0].src, "/icons/rafan.svg");

  const icon = await fetch(`${base}/icons/rafan.svg`);
  assert.equal(icon.status, 200);
  assert.match(await icon.text(), /<svg/);

  const pngIcon = await fetch(`${base}/icons/rafan-192.png`);
  assert.equal(pngIcon.status, 200);
  assert.match(pngIcon.headers.get("content-type"), /image\/png/);
  assert.deepEqual([...new Uint8Array(await pngIcon.arrayBuffer()).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  const installScript = await fetch(`${base}/install.js`);
  assert.equal(installScript.status, 200);
  assert.match(await installScript.text(), /beforeinstallprompt/);

  const serviceWorker = await fetch(`${base}/sw.js`);
  assert.equal(serviceWorker.status, 200);
  assert.match(await serviceWorker.text(), /rafan-shell-v1/);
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

test("valid JSON with malformed user collections fails startup", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rafan-invalid-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dataFile = path.join(directory, "store.json");
  fs.writeFileSync(dataFile, JSON.stringify({ users: { alice: { memories: "not-an-array" } } }));

  assert.throws(
    () => createRafan({
      dataFile,
      tokens: new Map([["user-token", "alice"]]),
      adminToken: "admin-token",
      callModel: async () => ({ content: [] }),
    }),
    /memories/
  );
});

test("tool calls tolerate malformed input and a malformed tool-use response", async (t) => {
  let round = 0;
  const { base } = await startServer(t, {
    callModel: async () => {
      round++;
      if (round === 1) {
        return {
          stop_reason: "tool_use",
          content: [{ type: "tool_use", id: "1", name: "remember", input: null }],
        };
      }
      return { stop_reason: "end_turn", content: [{ type: "text", text: "ঠিক আছে" }] };
    },
  });

  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { Authorization: "Bearer user-token", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "একটি স্মৃতি" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: "ঠিক আছে" });
});
