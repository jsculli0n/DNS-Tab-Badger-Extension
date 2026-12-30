import {recentlyAnswered, reachKey} from "./providers.js";

// Remembers when each filter last answered, so a filter that this network never
// reaches is not reported as a problem on every site.
const saveEvery = 60 * 60 * 1000;
let reach = {};
const ready = chrome.storage.local.get(reachKey).then(data => {
  reach = {...data[reachKey], ...reach};
}).catch(() => {});

export async function filterAnswered(name) {
  await ready;
  const now = Date.now();
  if (now - reach[name] < saveEvery) return;
  reach[name] = now;
  await chrome.storage.local.set({[reachKey]: reach});
}

export async function usuallyAnswer(names) {
  await ready;
  return names.filter(name => recentlyAnswered(reach, name));
}
