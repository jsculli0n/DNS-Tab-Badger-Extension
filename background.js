import {gatePage, gateEnabled, toggleGate, permitResume, clearResume} from "./first-visit.js";
import {settingsAccess} from "./settings-lock.js";
import {matchingException, updateException} from "./exceptions.js";
import {cacheSummary, clearAllowed} from "./allowed-cache.js";
import {checkFilters} from "./filters.js";
import {shouldBlock, siteHostname} from "./dns.js";
import {profileStatus, updateProfile} from "./profiles.js";

chrome.runtime.onInstalled.addListener(({reason}) => {
  if (reason === "install") void chrome.tabs.create({url: chrome.runtime.getURL("setup.html")});
});

const pendingNavigation = new Map();
const profileActions = new Set([
  "setup-profile", "verify-profile", "schedule-change", "cancel-change", "activate-change"
]);

async function notify(message) {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: "icon.png",
    title: "DNS Tab Badger",
    message
  });
}

function isCurrent(tabId, navigation, hostname, tab) {
  return pendingNavigation.get(tabId) === navigation &&
    siteHostname(tab.pendingUrl || tab.url) === hostname;
}

const notices = new Map();
const noticePage = chrome.runtime.getURL("blocked.html");

const healthLabels = {
  ready: ["", "Waiting for a site check"],
  ok: ["OK", "Site allowed"],
  partial: ["~", "Site allowed with fewer filters"],
  blocked: ["STOP", "Site blocked"],
  nxdomain: ["?", "Domain not found"],
  refused: ["?", "Lookup refused"],
  exception: ["EX", "Site exception applied"],
  unavailable: ["!", "Site could not be checked"],
  error: ["!", "Could not stop a site"]
};

async function setHealth(state, decision = {}, tabId, hostname) {
  const {unavailable = [], answers = {}, provider = "", allCached = false} = decision;
  const summary = {state, time: Date.now(), unavailable, answers, provider, allCached};
  const updates = {health: summary};
  if (tabId == null) return chrome.storage.session.set(updates);
  updates["verdict:" + tabId] = {...decision, ...summary, hostname};
  const [text, label] = healthLabels[state];
  await Promise.allSettled([
    chrome.storage.session.set(updates),
    chrome.action.setBadgeText({tabId, text}),
    chrome.action.setTitle({tabId, title: "DNS Tab Badger · " + label})
  ]);
}

function recordDecision(decision, tabId, hostname) {
  const incomplete = decision.unavailable?.length || Object.values(decision.answers || {}).includes("no-address");
  const state = decision.result === "allowed"
    ? (incomplete ? "partial" : "ok")
    : decision.result;
  return setHealth(state, decision, tabId, hostname);
}

async function initializeBadge() {
  await chrome.action.setBadgeText({text: ""});
  const {health} = await chrome.storage.session.get("health");
  if (!health || !Object.hasOwn(health, "allCached")) await setHealth("ready");
}
void initializeBadge().catch(() => {});

async function stopTab(tabId, hostname, url, result, provider) {
  const token = crypto.randomUUID();
  const notice = {token, hostname, result, provider, retry: result === "blocked" ? null : url};
  notices.set(tabId, notice);
  const redirect = chrome.tabs.update(tabId, {url: noticePage + "#" + token});
  void chrome.storage.session.set({["notice:" + tabId]: notice}).catch(() => {});
  try {
    await redirect;
  } catch {
    await setHealth("error", {}, tabId, hostname);
    await notify("The extension could not replace a tab. Close the affected tab.");
    return;
  }
  if (result === "blocked") await notify("A site was stopped. See the browser tab for details.");
}

async function checkNavigation({tabId, frameId, url}) {
  if (frameId !== 0) return;
  pendingNavigation.delete(tabId);
  if (url.startsWith(gatePage + "#")) return;
  if (url.startsWith(noticePage + "#") && url !== noticePage + "#preview") return;
  void chrome.action.setBadgeText({tabId, text:""}).catch(() => {});
  void chrome.action.setTitle({tabId, title:"DNS Tab Badger"}).catch(() => {});
  notices.delete(tabId);
  void chrome.storage.session.remove(["notice:" + tabId, "verdict:" + tabId]).catch(() => {});
  const hostname = siteHostname(url);
  if (!hostname) return;

  const navigation = Symbol();
  pendingNavigation.set(tabId, navigation);
  try {
    const {settings, exceptions} = await chrome.storage.local.get(["settings", "exceptions"]);
    if (pendingNavigation.get(tabId) !== navigation) return;
    const rule = matchingException(exceptions, hostname);
    if (rule) {
      await setHealth("exception", {rule}, tabId, hostname);
      return;
    }
    let endpoint = settings?.endpoint;
    let decision;
    while (pendingNavigation.get(tabId) === navigation) {
      decision = await checkFilters(endpoint, hostname, {fresh: false});
      const latest = await chrome.storage.local.get(["settings", "exceptions"]);
      if (pendingNavigation.get(tabId) !== navigation) return;
      const rule = matchingException(latest.exceptions, hostname);
      if (rule) {
        await setHealth("exception", {rule}, tabId, hostname);
        return;
      }
      if (latest.settings?.endpoint === endpoint) break;
      endpoint = latest.settings?.endpoint;
    }
    if (pendingNavigation.get(tabId) !== navigation) return;
    const tab = await chrome.tabs.get(tabId);
    if (!isCurrent(tabId, navigation, hostname, tab)) return;
    const {result, provider} = decision;
    void recordDecision(decision, tabId, hostname);
    if (shouldBlock(result) || result === "unavailable") {
      await stopTab(tabId, hostname, url, result, provider);
    } else {
      notices.delete(tabId);
      void chrome.storage.session.remove("notice:" + tabId).catch(() => {});
    }
  } finally {
    if (pendingNavigation.get(tabId) === navigation) pendingNavigation.delete(tabId);
  }
}

function check(details) {
  void checkNavigation(details).catch(() => {});
}

// Request filtering omits URL fragments. Carry a direct navigation's fragment
// through the local gate without sending it to DNS or writing it to disk.
const fragments = new Map();
chrome.webNavigation.onBeforeNavigate.addListener(details => {
  if (details.frameId !== 0) return;
  const {tabId,url} = details;
  if (url.startsWith(gatePage + "#")) return;
  fragments.delete(tabId);
  if (siteHostname(url) && url.includes("#")) fragments.set(tabId, url);
  check(details);
});
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) return;
  void clearResume(details.tabId).catch(() => {});
  if (details.url.startsWith(gatePage + "#")) {
    pendingNavigation.delete(details.tabId);
    return;
  }
  fragments.delete(details.tabId);
  if (details.transitionQualifiers.includes("server_redirect")) check(details);
});
chrome.tabs.onRemoved.addListener(tabId => {
  fragments.delete(tabId);
  void clearResume(tabId).catch(() => {});
  pendingNavigation.delete(tabId);
  notices.delete(tabId);
  void chrome.storage.session.remove(["notice:" + tabId, "retry:" + tabId, "verdict:" + tabId]).catch(() => {});
});

let settingsQueue = Promise.resolve();
chrome.permissions?.onRemoved?.addListener(({origins}) => {
  if (!origins?.length) return;
  settingsQueue = settingsQueue.then(async () => {
    if (!await gateEnabled()) await toggleGate(false);
  }).catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const fromSettings = sender.url === chrome.runtime.getURL("settings.html") &&
    sender.tab?.id != null && sender.frameId === 0 && Boolean(sender.documentId);
  const noticeUrl = chrome.runtime.getURL("blocked.html");
  const fromNotice = sender.url?.split("#")[0] === noticeUrl;
  const fromSetup = sender.url === chrome.runtime.getURL("setup.html");
  if (fromSetup && message.type !== "profile-status") return;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  if (fromPopup && !["tab-status", "retry"].includes(message.type)) return;
  const fromGate = sender.url?.startsWith(gatePage + "#") && sender.tab?.id != null && sender.frameId === 0;
  if (fromGate && message.type !== "first-visit-check") return;
  if (!fromSetup && !fromSettings && !fromNotice && !fromPopup && !fromGate) return;
  async function handle() {
    if (fromGate) {
      const id = sender.tab.id;
      let target = sender.url.slice(gatePage.length + 1);
      const original = fragments.get(id);
      if (original?.split("#")[0] === target) target = original;
      const hostname = siteHostname(target);
      if (!hostname || !await gateEnabled()) throw Error("First-visit protection is unavailable. Reopen the destination to continue.");
      let settings, exceptions, decision, rule;
      while (true) {
        ({settings,exceptions} = await chrome.storage.local.get(["settings","exceptions"]));
        rule = matchingException(exceptions, hostname);
        decision = rule ? {result:"allowed"} : await checkFilters(settings?.endpoint, hostname, {fresh:false});
        const latest = await chrome.storage.local.get(["settings","exceptions"]);
        if (latest.settings?.endpoint === settings?.endpoint && matchingException(latest.exceptions, hostname) === rule) break;
      }
      const tab = await chrome.tabs.get(id);
      if (tab.url !== sender.url || tab.pendingUrl && tab.pendingUrl !== sender.url) throw Error("The tab has moved on.");
      if (rule) await setHealth("exception", {rule}, id, hostname);
      else await recordDecision(decision, id, hostname);
      if (decision.result !== "allowed") {
        await stopTab(id, hostname, target, decision.result, decision.provider);
        return {};
      }
      await permitResume(id, target);
      return {resume:target};
    }
    let active;
    if (fromPopup) {
      [active] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
      const address = active?.pendingUrl || active?.url || "";
      const id = active?.id;
      const host = siteHostname(address);
      const verdictKey = "verdict:" + id;
      const noticeKey = "notice:" + id;
      const saved = await chrome.storage.session.get([verdictKey, noticeKey]);
      const notice = saved[noticeKey];
      const onNotice = notice && address === noticePage + "#" + notice.token;
      if (message.type === "tab-status") {
        const verdict = saved[verdictKey];
        const matched = verdict && verdict.hostname === (onNotice ? notice.hostname : host);
        const state = host ? (pendingNavigation.has(id) ? "checking" : "unchecked") : "empty";
        return {verdict: matched ? verdict : {state, hostname:host}, onNotice: Boolean(onNotice),
          retryToken: onNotice && notice.retry ? notice.token : null,
          lockEnabled: Boolean((await chrome.storage.local.get("settingsLock")).settingsLock)};
      }
      if (!onNotice || message.token !== notice.token) throw Error("This tab has moved on.");
    }
    if (fromNotice || fromPopup) {
      const source = active || sender.tab;
      const id = source?.id;
      if (id == null) throw new Error("Tab unavailable.");
      const key = "notice:" + id;
      const notice = notices.get(id) || (await chrome.storage.session.get(key))[key];
      if (!notice || source.url !== noticePage + "#" + notice.token) throw new Error("Notice details expired.");
      if (message.type === "details") return {hostname: notice.hostname, result: notice.result, provider: notice.provider};
      if (message.type !== "retry" || !notice.retry) throw new Error("Retry is unavailable.");
      const {settings, exceptions} = await chrome.storage.local.get(["settings", "exceptions"]);
      const exempt = matchingException(exceptions, notice.hostname);
      const decision = exempt ? {result: "allowed"} : await checkFilters(settings?.endpoint, notice.hostname);
      const {result, provider} = decision;
      const tab = await chrome.tabs.get(id);
      if (tab.pendingUrl || tab.url !== noticePage + "#" + notice.token) throw new Error("The tab has moved on.");
      if (exempt) void setHealth("exception", {rule:exempt}, id, notice.hostname);
      else void recordDecision(decision, id, notice.hostname);
      if (result === "unavailable") throw new Error("Still unable to check this site. Try again later.");
      if (result !== "allowed") {
        await stopTab(id, notice.hostname, notice.retry, result, provider);
        return {};
      }
      await chrome.tabs.update(id, {url: notice.retry});
      return {};
    }
    if (fromSettings) {
      const access = await settingsAccess(message.type, message.password, sender.documentId);
      if (message.type === "first-visit-status") return {enabled:await gateEnabled()};
      if (message.type === "set-first-visit") return toggleGate(message.enabled === true);
      if (["lock-status","unlock","enable-lock","lock-now","disable-lock"].includes(message.type)) return access;
    }
    if (["save-exception", "remove-exception"].includes(message.type)) {
      return updateException(message.type, message.hostname, message.includeSubdomains);
    }
    if (message.type === "cache-summary") return cacheSummary();
    if (message.type === "clear-allowed") {
      await clearAllowed();
      return {};
    }
    if (profileActions.has(message.type)) {
      const data = await updateProfile(message);
      if (["setup-profile", "activate-change"].includes(message.type)) await clearAllowed();
      if (["setup-profile", "activate-change"].includes(message.type)) await setHealth("ready");
      return data;
    }
    if (message.type === "profile-status") return profileStatus();
    if (message.type === "test-notification") {
      await notify("DNS Tab Badger notifications are working.");
      return {};
    }
    if (message.type === "check-domain") {
      const hostname = siteHostname(message.domain);
      if (!hostname) throw new Error("Enter a public website domain.");
      const {settings} = await chrome.storage.local.get("settings");
      return checkFilters(settings?.endpoint, hostname);
    }
    throw new Error("Unknown request.");
  }
  const response = fromSettings ? settingsQueue.then(handle) : handle();
  if (fromSettings) settingsQueue = response.catch(() => {});
  response.then(sendResponse, error => sendResponse({error: error.message}));
  return true;
});
