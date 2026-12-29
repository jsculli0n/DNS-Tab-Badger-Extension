// Changes that weaken protection wait a day. A request that nobody confirms lapses
// a day later, so it cannot be kept ready for an instant change some other time.
export const waitMs = 24 * 60 * 60 * 1000;
const storageKey = "pendingChanges";
let writes = Promise.resolve();

export function hasLapsed(availableAt) {
  return !Number.isFinite(availableAt) || Date.now() >= availableAt + waitMs;
}

export async function pendingChanges() {
  const {[storageKey]: saved = {}} = await chrome.storage.local.get(storageKey);
  return Object.fromEntries(Object.entries(saved).filter(([, {availableAt}]) => !hasLapsed(availableAt)));
}

function update(change) {
  const work = writes.then(async () => {
    const changes = await pendingChanges();
    const result = change(changes);
    await chrome.storage.local.set({[storageKey]: changes});
    return result;
  });
  writes = work.catch(() => {});
  return work;
}

export async function pendingChange(key) {
  return (await pendingChanges())[key] ?? null;
}

// A repeated request keeps its original deadline.
export function requestChange(key, details = {}) {
  return update(changes => changes[key] ??= {...details, availableAt: Date.now() + waitMs});
}

export async function readyChange(key) {
  const change = await pendingChange(key);
  if (!change) throw new Error("There’s no current request for this change. Request it again.");
  if (Date.now() < change.availableAt) throw new Error("The 24-hour wait is still in progress.");
  return change;
}

export function cancelChange(key) {
  return update(changes => { delete changes[key]; });
}
export const finishChange = cancelChange;
