// Rafan server. Uses only Node built-in modules, so no npm install is needed to run it.
// Run: ANTHROPIC_API_KEY=... RAFAN_TOKENS="tokenA:alice,tokenB:bob" ADMIN_TOKEN=... node rafan.js
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { MemoryCache } = require("./memory-cache");
const safety = require("./safety");
const stats = require("./stats");

const MODEL_DEFAULT = "claude-haiku-5-5";
const MAX_TOOL_ROUNDS = 5;
const RATE_PER_MIN = 30;
const BODY_LIMIT = 16 * 1024;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const TOOLS = [
  {
    name: "remember",
    description:
      "Save a fact the user told you about themselves, their routine or preferences. Never save passwords, OTPs, card numbers or other secrets.",
    input_schema: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] },
  },
  {
    name: "recall",
    description: "Search the user's saved memories by keyword.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "forget",
    description: "Delete one saved memory by its id. Use only when the user asks you to forget something.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "set_reminder",
    description:
      "Schedule a reminder. Convert the user's time to ISO 8601 with a +06:00 offset, for example 2026-12-07T07:00:00+06:00. The current time is in the system prompt.",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "What to remind the user about" },
        due: { type: "string", description: "ISO 8601 datetime with +06:00 offset" },
      },
      required: ["text", "due"],
    },
  },
  {
    name: "list_reminders",
    description: "List the user's upcoming reminders with ids.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "cancel_reminder",
    description: "Cancel a reminder by id. Use only when the user asks.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

function parseTokens(spec) {
  const map = new Map();
  for (const pair of String(spec || "").split(",")) {
    const i = pair.indexOf(":");
    if (i < 0) continue;
    const token = pair.slice(0, i).trim();
    const userId = pair.slice(i + 1).trim();
    if (token && userId) map.set(token, userId);
  }
  return map;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function lockedError() {
  const e = new Error("locked");
  e.code = "LOCKED";
  return e;
}

function decodeSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch (_) {
    throw httpError(400, "ভুল URL।");
  }
}

function json(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (c) => {
      if (failed) return;
      size += c.length;
      if (size > limit) {
        failed = true;
        reject(httpError(413, "অনুরোধ খুব বড়।"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (failed) return;
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (_) {
        reject(httpError(400, "ভুল JSON।"));
      }
    });
    req.on("error", reject);
  });
}

function textOf(content) {
  return (content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function makeAnthropicCaller(apiKey) {
  return async ({ model, system, tools, messages }) => {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model, max_tokens: 600, system, tools, messages }),
    });
    if (!r.ok) throw new Error("upstream " + r.status);
    return r.json();
  };
}

function createRafan(opts) {
  const {
    dataFile,
    tokens,
    adminToken,
    callModel,
    model = MODEL_DEFAULT,
    publicDir = null,
    now = () => Date.now(),
    helpline = safety.helplineInfo,
  } = opts;

  if (!tokens || tokens.size === 0) throw new Error("no user tokens configured");
  if (!adminToken) throw new Error("adminToken is required");
  if (typeof callModel !== "function") throw new Error("callModel is required");
  if (!dataFile) throw new Error("dataFile is required");

  const auditFile = path.join(path.dirname(dataFile), "audit.log");
  const histories = new Map();
  const burstLog = new Map();
  const rateLog = new Map();

  let store = { users: {} };
  try {
    store = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  if (!store || typeof store !== "object" || Array.isArray(store)) {
    throw new Error("data store must contain a JSON object");
  }
  if (!store.users) store.users = {};
  if (typeof store.users !== "object" || Array.isArray(store.users)) {
    throw new Error("data store users must be a JSON object");
  }
  for (const [id, data] of Object.entries(store.users)) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error(`data store user ${id} must contain a JSON object`);
    }
    if (data.memories !== undefined && !Array.isArray(data.memories)) {
      throw new Error(`data store memories for ${id} must be a JSON array`);
    }
    if (data.reminders !== undefined && !Array.isArray(data.reminders)) {
      throw new Error(`data store reminders for ${id} must be a JSON array`);
    }
    if (data.notifications !== undefined && !Array.isArray(data.notifications)) {
      throw new Error(`data store notifications for ${id} must be a JSON array`);
    }
  }

  function save() {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    const tmp = dataFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
    fs.renameSync(tmp, dataFile);
  }

  function audit(event, userId, detail = "") {
    fs.mkdirSync(path.dirname(auditFile), { recursive: true });
    const line = JSON.stringify({ at: new Date(now()).toISOString(), event, userId, detail }) + "\n";
    fs.appendFileSync(auditFile, line);
  }

  function userData(id) {
    if (!store.users[id] || typeof store.users[id] !== "object" || Array.isArray(store.users[id])) {
      store.users[id] = { memories: [], reminders: [], notifications: [] };
    }
    const d = store.users[id];
    d.memories = Array.isArray(d.memories) ? d.memories : [];
    d.reminders = Array.isArray(d.reminders) ? d.reminders : [];
    d.notifications = Array.isArray(d.notifications) ? d.notifications : [];
    return d;
  }

  const memCache = new MemoryCache({
    loadFn: (id) => userData(id).memories,
    saveFn: (id, mems) => {
      userData(id).memories = mems;
      save();
    },
  });

  function rateOk(userId) {
    const t = now();
    const recent = (rateLog.get(userId) || []).filter((x) => t - x < 60000);
    if (recent.length >= RATE_PER_MIN) return false;
    recent.push(t);
    rateLog.set(userId, recent);
    return true;
  }

  function authUser(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) return null;
    return tokens.get(m[1]) || null;
  }

  function isAdmin(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) return false;
    const a = Buffer.from(m[1]);
    const b = Buffer.from(adminToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function runTool(userId, name, input) {
    const clean = (s, n = 500) => String(s == null ? "" : s).trim().slice(0, n);
    input = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    switch (name) {
      case "remember": {
        const fact = clean(input.fact);
        if (!fact) return { error: "empty fact" };
        const m = memCache.add(userId, fact);
        if (!m) return { error: "empty fact" };
        return { saved: true, id: m.id };
      }
      case "recall": {
        const found = memCache.recall(userId, clean(input.query, 200), 10);
        return { results: found.map(({ id, text }) => ({ id, text })) };
      }
      case "forget": {
        const before = memCache.list(userId).length;
        const after = memCache.remove(userId, clean(input.id, 64));
        return { deleted: before !== after };
      }
      case "set_reminder": {
        const text = clean(input.text, 300);
        if (!text) return { error: "reminder text is required" };
        const due = new Date(input.due);
        if (isNaN(due.getTime())) return { error: "invalid time, use ISO 8601 with +06:00" };
        if (due.getTime() < now() - 60000) return { error: "that time is already in the past" };
        const d = userData(userId);
        const r = { id: crypto.randomBytes(6).toString("hex"), text, due: due.toISOString(), fired: false };
        d.reminders.push(r);
        save();
        return { scheduled: true, id: r.id, due_local: due.toLocaleString("en-GB", { timeZone: "Asia/Dhaka" }) };
      }
      case "list_reminders": {
        const d = userData(userId);
        return { reminders: d.reminders.filter((r) => !r.fired).map(({ id, text, due }) => ({ id, text, due })) };
      }
      case "cancel_reminder": {
        const d = userData(userId);
        const before = d.reminders.length;
        d.reminders = d.reminders.filter((r) => r.id !== clean(input.id, 64));
        save();
        return { cancelled: before !== d.reminders.length };
      }
      default:
        return { error: "unknown tool" };
    }
  }

  function lockUser(userId, reason) {
    userData(userId);
    safety.lockAccount(store, userId, reason);
    memCache.invalidate(userId);
    histories.delete(userId);
    save();
    audit("auto_lock", userId, reason);
  }

  async function chat(userId, message) {
    userData(userId);
    if (safety.isLocked(store, userId)) throw lockedError();

    const check = safety.checkMessage(message);
    if (check && check.level === "lock") {
      lockUser(userId, check.reason);
      throw lockedError();
    }
    if (check && check.level === "warn") audit("warn", userId, check.reason);

    const ctx = memCache.contextFor(userId, message);
    const memCtx = ctx.map((m) => `- [${m.id}] ${m.text}`).join("\n") || "(none)";
    const system =
      "You are Rafan, a private personal assistant for one user. " +
      "Reply in the user's language (Bangla, English or mixed). Keep replies short and natural, because they may be read aloud. " +
      "You only have access to this user's own memories and reminders. You cannot read email, social accounts or any other person's data. " +
      `Current time (Asia/Dhaka): ${new Date(now()).toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}.\n` +
      `Saved memories:\n${memCtx}`;

    const messages = [...(histories.get(userId) || []), { role: "user", content: message }];
    let reply = "";

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const data = await callModel({ model, system, tools: TOOLS, messages });
      const content = data.content || [];
      messages.push({ role: "assistant", content });

      if (data.stop_reason !== "tool_use") {
        reply = textOf(content);
        break;
      }

      const uses = content.filter((b) => b.type === "tool_use");
      if (uses.length === 0) break;
      if (safety.checkToolBurst(userId, now(), burstLog, uses.length)) {
        lockUser(userId, "tool_burst");
        throw lockedError();
      }

      const results = uses.map((b) => {
        audit("tool", userId, b.name);
        return {
          type: "tool_result",
          tool_use_id: String(b.id || ""),
          content: JSON.stringify(runTool(userId, b.name, b.input || {})),
        };
      });
      messages.push({ role: "user", content: results });
    }

    if (!reply) reply = "দুঃখিত, এটি শেষ করতে পারলাম না।";

    const hist = histories.get(userId) || [];
    hist.push({ role: "user", content: message }, { role: "assistant", content: reply });
    histories.set(userId, hist.slice(-12));
    return reply;
  }

  function fireDue(at = now()) {
    let fired = 0;
    for (const d of Object.values(store.users)) {
      if (!d || typeof d !== "object" || Array.isArray(d)) continue;
      for (const r of d.reminders || []) {
        if (!r || typeof r !== "object") continue;
        if (!r.fired && Date.parse(r.due) <= at) {
          r.fired = true;
          d.notifications = d.notifications || [];
          d.notifications.push({ id: r.id, text: r.text, at: new Date(at).toISOString() });
          fired++;
        }
      }
    }
    if (fired) save();
    return fired;
  }

  async function handleApi(req, res, url, userId) {
    const p = url.pathname;
    const m = req.method;

    if (m === "POST" && p === "/api/chat") {
      if (!rateOk(userId)) return json(res, 429, { error: "একটু পরে আবার চেষ্টা করুন।" });
      const body = await readBody(req);
      const message = body && typeof body.message === "string" ? body.message.trim() : "";
      if (!message || message.length > 2000) {
        return json(res, 400, { error: "বার্তা ১-২০০০ অক্ষরের মধ্যে হতে হবে।" });
      }
      try {
        const reply = await chat(userId, message);
        return json(res, 200, { reply });
      } catch (err) {
        if (err.code === "LOCKED") return json(res, 423, { error: "locked", helpline: helpline() });
        console.error("chat error:", err.message);
        return json(res, 502, { error: "AI সেবা এখন উপলব্ধ নয়।" });
      }
    }

    if (m === "GET" && p === "/api/status") {
      return json(res, 200, { locked: safety.isLocked(store, userId), helpline: helpline() });
    }

    if (m === "GET" && p === "/api/memories") {
      return json(res, 200, { memories: memCache.list(userId) });
    }

    const memMatch = /^\/api\/memories\/([^/]+)$/.exec(p);
    if (m === "DELETE" && memMatch) {
      memCache.remove(userId, decodeSegment(memMatch[1]));
      return json(res, 200, { ok: true });
    }

    if (m === "DELETE" && p === "/api/all") {
      const prevStatus = userData(userId).status;
      store.users[userId] = { memories: [], reminders: [], notifications: [], status: prevStatus };
      memCache.invalidate(userId);
      histories.delete(userId);
      save();
      return json(res, 200, { ok: true });
    }

    if (m === "GET" && p === "/api/reminders") {
      return json(res, 200, { reminders: userData(userId).reminders.filter((r) => !r.fired) });
    }

    if (m === "GET" && p === "/api/notifications") {
      const d = userData(userId);
      const out = d.notifications;
      d.notifications = [];
      save();
      return json(res, 200, { notifications: out });
    }

    return json(res, 404, { error: "not found" });
  }

  async function handleAdmin(req, res, url) {
    if (!isAdmin(req)) return json(res, 401, { error: "অননুমোদিত" });
    const p = url.pathname;
    const m = req.method;

    if (m === "GET" && p === "/admin/stats") return json(res, 200, stats.summary(store, now()));

    if (m === "GET" && p === "/admin/locked") {
      const list = Object.entries(store.users)
        .filter(([, d]) => d.status && d.status.locked)
        .map(([id, d]) => ({ userId: id, reason: d.status.reason, at: d.status.at }));
      return json(res, 200, { locked: list });
    }

    const unlock = /^\/admin\/unlock\/([^/]+)$/.exec(p);
    if (m === "POST" && unlock) {
      const body = await readBody(req);
      const userId = decodeSegment(unlock[1]);
      const staffId = String(body.staffId || "").slice(0, 100);
      const verifiedBy = String(body.verifiedBy || "").slice(0, 200);
      if (!staffId || !verifiedBy) return json(res, 400, { error: "staffId ও verifiedBy দিতে হবে।" });
      if (!store.users[userId]) return json(res, 404, { error: "ব্যবহারকারী নেই।" });
      const d = userData(userId);
      d.status = { locked: false, reason: null, at: new Date(now()).toISOString() };
      d.notifications.push({
        id: "unlock",
        text: "আপনার Rafan অ্যাকাউন্ট আবার চালু করা হয়েছে।",
        at: new Date(now()).toISOString(),
      });
      save();
      audit("unlock", userId, `by=${staffId} verified=${verifiedBy}`);
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: "not found" });
  }

  function serveStatic(res, p) {
    if (!publicDir) return json(res, 404, { error: "not found" });
    let rel;
    try {
      rel = p === "/" ? "index.html" : decodeSegment(p.slice(1));
    } catch (e) {
      return json(res, e.status || 400, { error: e.message });
    }
    const base = path.resolve(publicDir);
    const file = path.resolve(base, rel);
    if (file !== base && !file.startsWith(base + path.sep)) return json(res, 403, { error: "forbidden" });
    fs.readFile(file, (err, buf) => {
      if (err) return json(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(buf);
    });
  }

  async function handle(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:"
    );
    try {
      const url = new URL(req.url, "http://localhost");
      const p = url.pathname;

      if (req.method === "GET" && p === "/health") return json(res, 200, { ok: true });

      if (p.startsWith("/api/")) {
        const userId = authUser(req);
        if (!userId) return json(res, 401, { error: "অননুমোদিত" });
        userData(userId);
        stats.touch(store, userId, now());
        return await handleApi(req, res, url, userId);
      }

      if (p.startsWith("/admin/")) return await handleAdmin(req, res, url);

      if (req.method === "GET") return serveStatic(res, p);

      return json(res, 404, { error: "not found" });
    } catch (e) {
      if (e.status) return json(res, e.status, { error: e.message });
      console.error("server error:", e.message);
      return json(res, 500, { error: "সার্ভার ত্রুটি।" });
    }
  }

  const server = http.createServer(handle);
  return { server, fireDue, save, store: () => store };
}

module.exports = { createRafan, parseTokens, makeAnthropicCaller, TOOLS };

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY is not set");
    process.exit(1);
  }
  const app = createRafan({
    dataFile: process.env.DATA_FILE || path.join(__dirname, "data", "store.json"),
    tokens: parseTokens(process.env.RAFAN_TOKENS),
    adminToken: process.env.ADMIN_TOKEN,
    model: process.env.MODEL || MODEL_DEFAULT,
    publicDir: path.join(__dirname, "..", "www"),
    callModel: makeAnthropicCaller(apiKey),
    helpline: safety.helplineInfo,
  });
  setInterval(() => {
    try {
      app.fireDue();
    } catch (e) {
      console.error("reminder error:", e.message);
    }
  }, 15000);
  app.server.listen(PORT, () => console.log(`Rafan running on http://localhost:${PORT}`));
}
