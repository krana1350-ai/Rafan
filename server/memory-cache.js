// Rafan memory cache: per-user LRU cache in front of the store, with keyword-based recall.
// Every user's cache is isolated. Writes go to the store first, then the cache is updated.

class LRU {
  constructor(maxEntries = 1000, ttlMs = 10 * 60 * 1000) {
    this.max = maxEntries;
    this.ttl = ttlMs;
    this.map = new Map();
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (Date.now() > e.exp) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, e);
    return e.val;
  }
  set(key, val) {
    this.map.delete(key);
    this.map.set(key, { val, exp: Date.now() + this.ttl });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
  delete(key) {
    this.map.delete(key);
  }
}

const STOP = new Set([
  "the", "a", "an", "is", "am", "are",
  "এর", "কি", "কী", "আমার", "আমি", "তুমি", "এবং", "ও", "একটি",
]);

// \p{L} = letters, \p{M} = combining marks (Bengali vowel signs like ি া ু are category M),
// \p{N} = numbers. Keeping \p{M} is essential, or Bengali words get broken apart.
function tokens(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t));
}

function score(queryTokens, text) {
  const set = new Set(tokens(text));
  let s = 0;
  for (const q of queryTokens) if (set.has(q)) s++;
  return s;
}

class MemoryCache {
  // loadFn(userId) -> array of memories; saveFn(userId, memories) persists them.
  constructor({ loadFn, saveFn, maxUsers = 1000, ttlMs = 10 * 60 * 1000 }) {
    this.loadFn = loadFn;
    this.saveFn = saveFn;
    this.cache = new LRU(maxUsers, ttlMs);
  }

  _get(userId) {
    let mems = this.cache.get(userId);
    if (!mems) {
      const loaded = this.loadFn(userId);
      mems = Array.isArray(loaded) ? [...loaded] : [];
      this.cache.set(userId, mems);
    }
    return mems;
  }

  list(userId) {
    return this._get(userId).slice();
  }

  add(userId, text) {
    text = String(text == null ? "" : text).trim();
    if (!text) return null;
    const mems = this._get(userId);
    const m = {
      id: Math.random().toString(16).slice(2, 14),
      text,
      created: new Date().toISOString(),
    };
    mems.push(m);
    this.saveFn(userId, mems);
    this.cache.set(userId, mems);
    return m;
  }

  remove(userId, id) {
    const mems = this._get(userId).filter((m) => m.id !== id);
    this.saveFn(userId, mems);
    this.cache.set(userId, mems);
    return mems.length;
  }

  recall(userId, query, limit = 5) {
    const q = tokens(query);
    limit = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : 5;
    return this._get(userId)
      .filter((m) => m && typeof m === "object")
      .map((m) => ({ m, s: score(q, m.text) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || String(b.m.created || "").localeCompare(String(a.m.created || "")))
      .slice(0, limit)
      .map((x) => x.m);
  }

  contextFor(userId, message, relevantN = 15, recentN = 5) {
    relevantN = Number.isFinite(Number(relevantN)) ? Math.max(0, Math.floor(Number(relevantN))) : 15;
    recentN = Number.isFinite(Number(recentN)) ? Math.max(0, Math.floor(Number(recentN))) : 5;
    const relevant = this.recall(userId, message, relevantN);
    const recent = recentN === 0 ? [] : this._get(userId).slice(-recentN);
    const seen = new Set();
    return [...relevant, ...recent].filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
  }

  invalidate(userId) {
    this.cache.delete(userId);
  }
}

module.exports = { MemoryCache, tokens };
