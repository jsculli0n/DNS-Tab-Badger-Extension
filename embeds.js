import {blockedSites, matchingBlock} from "./block-list.js";
import {siteHostname} from "./dns.js";
import {exceptionSettings, matchingException} from "./exceptions.js";
import {queryFilters} from "./filters.js";
import {protectionEnabled} from "./protections.js";
import {filterKey, savedFilters} from "./providers.js";
import {embedRuleIds} from "./first-visit.js";

// Embedded pages have their own cache, so busy pages do not push visited sites out of the main one.
const storageKey = "embedDecisions";
const limit = 512;
const hour = 60 * 60 * 1000;
const lifetimes = {allowed: hour, blocked: 24 * hour};
const [filterRuleId, listRuleId] = embedRuleIds;
const pending = new Map();
let decisions = new Map();
let generation = 0;
let writes = Promise.resolve();

const ready = chrome.storage.session.get(storageKey).then(data => {
  const saved = data[storageKey];
  if (Array.isArray(saved)) decisions = new Map(saved.filter(([, {until}]) => until > Date.now()));
}).catch(() => {});

// Known blocked hosts are refused by the browser before an embedded page starts loading.
export function syncEmbedRules() {
  writes = writes.catch(() => {}).then(async () => {
    await ready;
    const addRules = [];
    if (await protectionEnabled("embeds")) {
      const [sites, {exceptions}] = await Promise.all([blockedSites(), exceptionSettings()]);
      const now = Date.now();
      const blocked = [...decisions].filter(([host, {result, until}]) =>
        result === "blocked" && until > now && !matchingException(exceptions, host)).map(([host]) => host);
      const excepted = Object.keys(exceptions).filter(host => exceptions[host].active);
      const rule = (id, requestDomains, excludedRequestDomains) => ({
        id, priority: 1, action: {type: "block"},
        condition: {requestDomains, ...(excludedRequestDomains?.length && {excludedRequestDomains}),
          resourceTypes: ["sub_frame", "object", "image", "media"]}
      });
      if (blocked.length) addRules.push(rule(filterRuleId, blocked, excepted));
      if (sites.length) addRules.push(rule(listRuleId, sites));
    }
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: embedRuleIds, addRules});
  });
  return writes;
}

export async function clearEmbedDecisions() {
  await ready;
  generation++;
  pending.clear();
  decisions.clear();
  await chrome.storage.session.remove(storageKey);
  await syncEmbedRules();
}

async function filterResult(hostname) {
  const saved = decisions.get(hostname);
  if (saved?.until > Date.now()) return saved.result;
  if (pending.has(hostname)) return pending.get(hostname);
  const started = generation;
  const work = (async () => {
    const {settings, [filterKey]: selected} = await chrome.storage.local.get(["settings", filterKey]);
    const {result, unavailable} = await queryFilters(settings?.endpoint, hostname, savedFilters(selected));
    if (started !== generation) return "unavailable";
    // An unverified embedded page is left alone, because pages often embed many hosts.
    const lifetime = result === "allowed" && unavailable.length ? hour / 12 : lifetimes[result] ?? hour / 12;
    // An expired block still has a browser rule, which must go once the site is allowed.
    const wasBlocked = decisions.get(hostname)?.result === "blocked";
    decisions.delete(hostname);
    decisions.set(hostname, {result, until: Date.now() + lifetime});
    if (decisions.size > limit) decisions.delete(decisions.keys().next().value);
    await chrome.storage.session.set({[storageKey]: [...decisions]});
    if (result === "blocked" || wasBlocked) await syncEmbedRules();
    return result;
  })().finally(() => {
    if (pending.get(hostname) === work) pending.delete(hostname);
  });
  pending.set(hostname, work);
  return work;
}

async function isBlocked(hostname) {
  const [sites, {exceptions}] = await Promise.all([blockedSites(), exceptionSettings()]);
  if (matchingBlock(sites, hostname)) return true;
  if (matchingException(exceptions, hostname)) return false;
  return await filterResult(hostname) === "blocked";
}

function emptyFrame(hostname) {
  if (location.hostname.replace(/\.$/, "") !== hostname) return;
  window.stop();
  location.replace("about:blank");
}

// Runs when an embedded page starts loading and again when it commits, which covers redirects.
export async function checkEmbed({tabId, frameId, url}) {
  const hostname = siteHostname(url);
  if (!hostname || !await protectionEnabled("embeds")) return;
  await ready;
  if (!await isBlocked(hostname)) return;
  const frame = await chrome.webNavigation.getFrame({tabId, frameId});
  if (!frame || frame.errorOccurred || siteHostname(frame.url) !== hostname) return;
  await chrome.scripting.executeScript({
    target: {tabId, frameIds: [frameId]}, injectImmediately: true, func: emptyFrame, args: [hostname]
  });
}
