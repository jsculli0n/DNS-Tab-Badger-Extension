const storageKey = "allowedSiteDecisions";
const minute = 60 * 1000;
const hour = 60 * 60 * 1000;
const lifetimes = {allowed: 15 * minute, blocked: 24 * hour};
const limit = 128;
const pending = new Map();
let entries = new Map();
let writes = Promise.resolve();

function checkLifetime(decision) {
  const result = decision.result ?? "allowed";
  return result === "allowed" && decision.unavailable?.length ? minute : lifetimes[result];
}

const ready = chrome.storage.session.get(storageKey).then(data => {
  const saved = data[storageKey];
  if (Array.isArray(saved)) {
    const now = Date.now();
    entries = new Map(saved.flatMap(([key, entry]) => {
      const result = entry.result ?? "allowed";
      const checkedAt = Number.isFinite(entry.checkedAt) ? entry.checkedAt :
        result === "blocked" ? entry.until - lifetimes.blocked : NaN;
      const until = Math.min(entry.until, checkedAt + checkLifetime(entry));
      return until > now ? [[key, {...entry, result, checkedAt, until}]] : [];
    }).slice(-limit));
  }
  return chrome.storage.session.remove("allowedDnsChecks");
}).catch(() => {});

function persist() {
  writes = writes.then(() => chrome.storage.session.set({[storageKey]: [...entries]})).catch(() => {});
  return writes;
}

export function providerResponded(provider) {
  let changed = false;
  for (const [key, entry] of entries) {
    if (entry.result !== "blocked" && entry.unavailable?.includes(provider)) {
      entries.delete(key);
      changed = true;
    }
  }
  if (changed) void persist();
}

export async function cacheSummary() {
  await ready;
  const active = [...entries.values()].filter(entry => entry.until > Date.now());
  const blocked = active.filter(entry => entry.result === "blocked").length;
  return {allowed: active.length - blocked, blocked, limit};
}

export async function clearAllowed() {
  await ready;
  pending.clear();
  entries.clear();
  await persist();
}

export async function checkSite(key, fresh, run) {
  await ready;
  if (pending.has(key)) return pending.get(key);
  const entry = entries.get(key);
  if (!fresh && entry?.until > Date.now()) {
    return {...entry, allCached: true};
  }
  const work = run().then(async decision => {
    decision.checkedAt = Date.now();
    if (pending.get(key) === work) {
      const previous = entries.delete(key);
      const lifetime = checkLifetime(decision);
      if (lifetime) {
        decision.until = decision.checkedAt + lifetime;
        entries.set(key, {...decision});
        if (entries.size > limit) entries.delete(entries.keys().next().value);
      }
      if (previous || lifetime) await persist();
    }
    return decision;
  }).finally(() => {
    if (pending.get(key) === work) pending.delete(key);
  });
  pending.set(key, work);
  return work;
}
