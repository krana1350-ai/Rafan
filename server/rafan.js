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
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const TOOLS = [
