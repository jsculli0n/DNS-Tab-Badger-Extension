import {blockHostname, blockListLabel, blockListStatus, matchingBlock, updateBlockList} from "./block-list.js";
import {saveBlockPage} from "./block-page.js";
import {checkEmbed, clearEmbedDecisions, syncEmbedRules} from "./embeds.js";
import {changeProtection, cleanUpAfterUpdate, protectionStatus, syncRulesets} from "./protections.js";
import {cancelChange, finishChange, pendingChange, readyChange, requestChange} from "./pending-changes.js";
import {approvalExpiryAlarm, gatePage, gateEnabled, cleanDisabledGate, permitResume, clearResume} from "./first-visit.js";
import {settingsAccess} from "./settings-lock.js";
import {exceptionSettings, matchingException, updateException} from "./exceptions.js";
import {cacheSummary, clearAllowed, refreshApprovalRules} from "./allowed-cache.js";
import {checkFilters, queryFilters} from "./filters.js";
import {filterKey, isIncomplete, savedFilters, validateFilters} from "./providers.js";
import {shouldBlock, siteHostname} from "./dns.js";
import {profileStatus, updateProfile} from "./profiles.js";

chrome.runtime.onInstalled.addListener(({reason}) => {
  if (reason === "install") void chrome.tabs.create({url: chrome.runtime.getURL("setup.html")});
  if (reason === "update") void cleanUpAfterUpdate().catch(() => {});
});
chrome.alarms.onAlarm.addListener(({name}) => {
  if (name === approvalExpiryAlarm) void refreshApprovalRules().catch(() => {});
});
void refreshApprovalRules().catch(() => {});
void syncRulesets().catch(() => {});
void syncEmbedRules().catch(() => {});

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
const checkErrorMessage = "DNS Tab Badger couldn’t complete the check. Try again.";

// Private windows cannot load extension pages, and extensions cannot open data: URLs.
// A stopped private tab goes blank; the badge, popup and a notification explain why.
const privateNoticePage = "about:blank#site-stopped";

const colors = {positive: "#17664e", caution: "#83540a", critical: "#a13f39", progress: "#22688a"};
const healthLabels = {
  ready: ["", "Waiting for a site check"],
  ok: ["OK", "Site allowed", colors.positive],
  partial: ["~", "Site allowed, but a usual filter did not answer", colors.caution],
  blocked: ["STOP", "Site blocked", colors.critical],
  nxdomain: ["?", "Domain not found", colors.caution],
  refused: ["?", "Lookup refused", colors.caution],
  exception: ["EX", "Site exception applied", colors.progress],
  unavailable: ["!", "Site could not be checked", colors.caution],
  "check-error": ["!", "Extension check failed", colors.critical],
  error: ["!", "Could not stop a site", colors.critical]
};

function showBadge(tabId, state) {
  const [text, label, color] = healthLabels[state];
  return Promise.allSettled([
    chrome.action.setBadgeText({tabId, text}),
    chrome.action.setTitle({tabId, title: "DNS Tab Badger · " + label}),
    ...(color ? [
      chrome.action.setBadgeBackgroundColor({tabId, color}),
      chrome.action.setBadgeTextColor({tabId, color: "#ffffff"})
    ] : [])
  ]);
}

// The browser clears a tab's badge when a page commits, which is often after a fast check.
async function restoreBadge(tabId, url) {
  const key = "verdict:" + tabId;
  const verdict = (await chrome.storage.session.get(key))[key];
  if (!verdict || pendingNavigation.has(tabId)) return;
  const onNotice = url.startsWith(noticePage + "#") || url === privateNoticePage;
  const allowed = ["ok", "partial", "exception"].includes(verdict.state);
  if (onNotice ? !allowed : verdict.hostname === siteHostname(url)) await showBadge(tabId, verdict.state);
}

async function setHealth(state, decision = {}, tabId, hostname) {
  const {unavailable = [], missing = [], answers = {}, provider = "", allCached = false} = decision;
  const summary = {state, time: Date.now(), unavailable, missing, answers, provider, allCached};
  const updates = {health: summary};
  if (tabId == null) return chrome.storage.session.set(updates);
  updates["verdict:" + tabId] = {...decision, ...summary, hostname};
  await Promise.allSettled([chrome.storage.session.set(updates), showBadge(tabId, state)]);
}

function recordDecision(decision, tabId, hostname) {
  if (decision.rule) return setHealth("exception", {rule: decision.rule}, tabId, hostname);
  const state = decision.result === "allowed"
    ? (isIncomplete(decision) ? "partial" : "ok")
    : decision.result;
  return setHealth(state, decision, tabId, hostname);
}

async function sitePolicy(hostname) {
  const {settings, exceptions, blockedSites, [filterKey]: selected} =
    await chrome.storage.local.get(["settings", "exceptions", "blockedSites", filterKey]);
  return {endpoint: settings?.endpoint, block: matchingBlock(blockedSites, hostname), rule: matchingException(exceptions, hostname), selection: savedFilters(selected)};
}

// Your own block list wins over an exception and needs no DNS lookup.
const listBlock = {result: "blocked", provider: blockListLabel};

async function checkWithPolicy(hostname, tabIsCurrent, fresh) {
  let policy = await sitePolicy(hostname);
  while (await tabIsCurrent()) {
    const {endpoint, block, rule, selection} = policy;
    const decision = block ? listBlock : rule ? {result: "allowed", rule} : await checkFilters(endpoint, hostname, {fresh, selection});
    if (!await tabIsCurrent()) return null;
    policy = await sitePolicy(hostname);
    if (policy.endpoint === endpoint && policy.block === block && policy.rule === rule && policy.selection.join() === selection.join()) return decision;
  }
  return null;
}

async function checkFromPage(tabId, address, hostname, fresh) {
  const tabIsCurrent = async () => {
    const tab = await chrome.tabs.get(tabId);
    return tab.url === address && (!tab.pendingUrl || tab.pendingUrl === address);
  };
  let decision;
  try {
    decision = await checkWithPolicy(hostname, tabIsCurrent, fresh);
  } catch {
    if (await tabIsCurrent().catch(() => false)) await setHealth("check-error", {}, tabId, hostname);
    throw new Error(checkErrorMessage);
  }
  if (!decision) throw new Error("The tab has moved on.");
  return decision;
}

async function initializeBadge() {
  await chrome.action.setBadgeText({text: ""});
  const {health} = await chrome.storage.session.get("health");
  if (!health || !Object.hasOwn(health, "allCached")) await setHealth("ready");
}
void initializeBadge().catch(() => {});

async function stopTab(tabId, hostname, url, result, provider) {
  const {incognito} = await chrome.tabs.get(tabId).catch(() => ({}));
  let redirect;
  if (incognito) {
    redirect = chrome.tabs.update(tabId, {url: privateNoticePage});
  } else {
    const token = crypto.randomUUID();
    const notice = {token, hostname, result, provider, retry: result === "blocked" ? null : url};
    notices.set(tabId, notice);
    redirect = chrome.tabs.update(tabId, {url: noticePage + "#" + token});
    void chrome.storage.session.set({["notice:" + tabId]: notice}).catch(() => {});
  }
  try {
    await redirect;
  } catch {
    await setHealth("error", {}, tabId, hostname);
    void notify("The extension could not replace a tab. Close the affected tab.").catch(() => {});
    return false;
  }
  const message = incognito
    ? result === "blocked" ? "A site was stopped in a private window." : "A site in a private window could not be verified. Open it again to retry."
    : result === "blocked" ? "A site was stopped. See the browser tab for details." : "";
  if (message) void notify(message).catch(() => {});
  return true;
}

async function checkNavigation({tabId, frameId, url}) {
  if (frameId !== 0) return;
  pendingNavigation.delete(tabId);
  if (url.startsWith(gatePage + "#")) return;
  if (url.startsWith(noticePage + "#") && !url.startsWith(noticePage + "#preview")) return;
  if (url === privateNoticePage) return;
  void chrome.action.setBadgeText({tabId, text:""}).catch(() => {});
  void chrome.action.setTitle({tabId, title:"DNS Tab Badger"}).catch(() => {});
  notices.delete(tabId);
  void chrome.storage.session.remove(["notice:" + tabId, "verdict:" + tabId]).catch(() => {});
  const hostname = siteHostname(url);
  if (!hostname) return;

  const navigation = Symbol();
  pendingNavigation.set(tabId, navigation);
  const tabIsCurrent = async () => pendingNavigation.get(tabId) === navigation &&
    isCurrent(tabId, navigation, hostname, await chrome.tabs.get(tabId));
  try {
    // The browser may still report the previous URL before navigation commits.
    const navigationIsCurrent = () => pendingNavigation.get(tabId) === navigation;
    const decision = await checkWithPolicy(hostname, navigationIsCurrent, false);
    if (!decision || !await tabIsCurrent()) return;
    const {result, provider} = decision;
    void recordDecision(decision, tabId, hostname);
    if (shouldBlock(result) || result === "unavailable") {
      await stopTab(tabId, hostname, url, result, provider);
    } else {
      notices.delete(tabId);
      void chrome.storage.session.remove("notice:" + tabId).catch(() => {});
    }
  } catch {
    const current = await tabIsCurrent().catch(() => null);
    if (pendingNavigation.get(tabId) !== navigation || current === false) return;
    void setHealth("check-error", {}, tabId, hostname);
    if (current) await stopTab(tabId, hostname, url, "check-error", "");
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
  if (details.frameId !== 0) return void checkEmbed(details).catch(() => {});
  const {tabId,url} = details;
  if (url.startsWith(gatePage + "#")) return;
  fragments.delete(tabId);
  if (siteHostname(url) && url.includes("#")) fragments.set(tabId, url);
  check(details);
});
chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId !== 0) return void checkEmbed(details).catch(() => {});
  void clearResume(details.tabId).catch(() => {});
  if (details.url.startsWith(gatePage + "#")) {
    pendingNavigation.delete(details.tabId);
    return;
  }
  fragments.delete(details.tabId);
  if (details.transitionQualifiers.includes("server_redirect")) check(details);
  void restoreBadge(details.tabId, details.url).catch(() => {});
});
// First-visit protection redirects to the checking page. A private tab cannot
// load that page, so run the same check here and continue from the background.
chrome.webNavigation.onErrorOccurred.addListener(({tabId, frameId, url}) => {
  if (frameId !== 0 || !url.startsWith(gatePage + "#")) return;
  void (async () => {
    if (!(await chrome.tabs.get(tabId)).incognito) return;
    pendingNavigation.delete(tabId);
    const {resume} = await checkFromGate(tabId, url, {fromBackground: true});
    if (resume) await chrome.tabs.update(tabId, {url: resume});
  })().catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  fragments.delete(tabId);
  void clearResume(tabId).catch(() => {});
  pendingNavigation.delete(tabId);
  notices.delete(tabId);
  void chrome.storage.session.remove(["notice:" + tabId, "retry:" + tabId, "verdict:" + tabId]).catch(() => {});
});

async function checkFromGate(id, address, options) {
  let target = address.slice(gatePage.length + 1);
  const original = fragments.get(id);
  if (original?.split("#")[0] === target) target = original;
  const hostname = siteHostname(target);
  if (!hostname || !await gateEnabled()) throw Error("First-visit protection is unavailable. Reopen the destination to continue.");
  const decision = await checkFromPage(id, address, hostname, false);
  void recordDecision(decision, id, hostname);
  if (decision.result !== "allowed") {
    if (!await stopTab(id, hostname, target, decision.result, decision.provider)) {
      throw new Error("The extension couldn’t show the site notice. Close this tab or retry.");
    }
    return {};
  }
  try {
    await permitResume(id, target, options);
  } catch {
    await setHealth("check-error", {}, id, hostname);
    throw new Error(checkErrorMessage);
  }
  return {resume:target};
}

async function clearChecks() {
  await clearAllowed();
  await clearEmbedDecisions();
}

async function filterStatus() {
  const {[filterKey]: selected} = await chrome.storage.local.get(filterKey);
  return {selection: savedFilters(selected), pending: await pendingChange("filters")};
}

async function applyFilters(selection) {
  if (selection.join() === (await filterStatus()).selection.join()) return;
  await chrome.storage.local.set({[filterKey]: {filters: selection}});
  await clearChecks();
  await setHealth("ready");
}

// In Commitment mode an added filter applies now and a removed one waits.
async function changeFilters(requested) {
  const wanted = validateFilters(requested);
  const {selection: current, pending} = await filterStatus();
  const remove = current.filter(id => !wanted.includes(id));
  const {exceptionDelay} = await exceptionSettings();
  if (!remove.length || !exceptionDelay.enabled) {
    await applyFilters(wanted);
    if (pending && !exceptionDelay.enabled) await cancelChange("filters");
    return filterStatus();
  }
  if (pending && pending.remove.join() !== remove.join()) {
    throw new Error("Cancel the pending filter change before requesting another.");
  }
  await applyFilters(validateFilters([...current, ...wanted.filter(id => !current.includes(id))]));
  await requestChange("filters", {remove});
  return filterStatus();
}

// Setup looks up example.com, so a choice that this network cannot reach is noticed early.
async function filtersAnswer() {
  const {settings} = await chrome.storage.local.get("settings");
  if (settings?.endpoint) return {answered: true}; // A personal profile can verify sites on its own.
  const {selection} = await filterStatus();
  const {result} = await queryFilters(undefined, "example.com", selection);
  return {answered: result !== "unavailable"};
}

// Tabs already showing a newly listed site are stopped too.
async function stopListedTabs() {
  const {blockedSites} = await chrome.storage.local.get("blockedSites");
  for (const {id, url} of await chrome.tabs.query({})) {
    const hostname = siteHostname(url);
    if (hostname && matchingBlock(blockedSites, hostname)) check({tabId: id, frameId: 0, url});
  }
}

async function changeBlockList(action, hostname) {
  const status = await updateBlockList(action, hostname);
  await Promise.all([refreshApprovalRules(), syncEmbedRules()]);
  if (action === "add") await stopListedTabs();
  return status;
}

async function applyProtection(name, action) {
  const status = await changeProtection(name, action);
  if (name === "firstVisit" && status.firstVisit.enabled) await refreshApprovalRules().catch(() => {});
  if (name === "embeds") await syncEmbedRules();
  return status;
}

async function settingsLocked() {
  return Boolean((await chrome.storage.local.get("settingsLock")).settingsLock);
}

let settingsQueue = Promise.resolve();
chrome.permissions?.onRemoved?.addListener(({origins}) => {
  if (!origins?.length) return;
  void cleanDisabledGate().catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const fromSettings = sender.url?.split("#")[0] === chrome.runtime.getURL("settings.html") &&
    sender.tab?.id != null && sender.frameId === 0 && Boolean(sender.documentId);
  const noticeUrl = chrome.runtime.getURL("blocked.html");
  const fromNotice = sender.url?.split("#")[0] === noticeUrl;
  const fromSetup = sender.url === chrome.runtime.getURL("setup.html");
  if (fromSetup && !["profile-status", "protection-status", "turn-on-protections", "filter-status", "set-dns-filters", "test-filters"].includes(message.type)) return;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
  if (fromPopup && !["tab-status", "retry", "check-tab", "block-tab"].includes(message.type)) return;
  const fromGate = sender.url?.startsWith(gatePage + "#") && sender.tab?.id != null && sender.frameId === 0;
  if (fromGate && message.type !== "first-visit-check") return;
  if (!fromSetup && !fromSettings && !fromNotice && !fromPopup && !fromGate) return;
  async function handle() {
    if (fromGate) return checkFromGate(sender.tab.id, sender.url);
    let active;
    if (fromPopup) {
      [active] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
      const address = active?.pendingUrl || active?.url || "";
      const id = active?.id;
      const onGate = address.startsWith(gatePage + "#");
      const host = siteHostname(onGate ? address.slice(gatePage.length + 1) : address);
      const verdictKey = "verdict:" + id;
      const noticeKey = "notice:" + id;
      const saved = await chrome.storage.session.get([verdictKey, noticeKey]);
      const notice = saved[noticeKey];
      const onNotice = notice && address === noticePage + "#" + notice.token;
      if (message.type === "tab-status") {
        const verdict = saved[verdictKey];
        const onPrivateNotice = address === privateNoticePage && Boolean(verdict);
        const matched = verdict && (onPrivateNotice || verdict.hostname === (onNotice ? notice.hostname : host));
        const state = host ? (onGate || pendingNavigation.has(id) ? "checking" : "unchecked") : "empty";
        const [lockEnabled, protections] = await Promise.all([settingsLocked(), protectionStatus().catch(() => null)]);
        return {verdict: matched ? verdict : {state, hostname:host}, onNotice: Boolean(onNotice) || onPrivateNotice,
          retryToken: onNotice && notice.retry ? notice.token : null,
          lockEnabled, protections, blockHost: host && !onGate && !lockEnabled ? blockHostname(host) : null};
      }
      if (message.type === "check-tab") {
        if (!host || onGate) throw Error("There’s no website to check in this tab.");
        await checkNavigation({tabId:id, frameId:0, url:address});
        return {};
      }
      if (message.type === "block-tab") {
        if (await settingsLocked()) throw Error("Unlock settings to block a site.");
        if (!host || onGate || blockHostname(host) !== message.hostname) throw Error("This tab has moved on.");
        await changeBlockList("add", message.hostname);
        return {};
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
      const decision = await checkFromPage(id, source.url, notice.hostname, true);
      const {result, provider} = decision;
      void recordDecision(decision, id, notice.hostname);
      if (result === "unavailable") throw new Error("Still unable to check this site. Try again later.");
      if (result !== "allowed") {
        if (!await stopTab(id, notice.hostname, notice.retry, result, provider)) {
          throw new Error("The extension couldn’t show the site notice. Close this tab or retry.");
        }
        return {};
      }
      try {
        await chrome.tabs.update(id, {url: notice.retry});
      } catch {
        await setHealth("check-error", {}, id, notice.hostname);
        throw new Error("The extension couldn’t reopen this tab. Try again.");
      }
      return {};
    }
    if (fromSetup && message.type !== "profile-status") {
      if (message.type === "test-filters") return filtersAnswer();
      if (message.type === "set-dns-filters") {
        if (await settingsLocked()) throw Error("Unlock settings to change filters.");
        return changeFilters(message.selection);
      }
      if (message.type === "filter-status") {
        const {exceptionDelay} = await exceptionSettings();
        return {...await filterStatus(), locked: await settingsLocked(), delayed: exceptionDelay.enabled};
      }
      if (message.type === "turn-on-protections") {
        if (await settingsLocked()) throw Error("Unlock settings to change protections.");
        for (const name of message.names) await applyProtection(name, "enable");
      }
      return {...await protectionStatus(), locked: await settingsLocked()};
    }
    if (fromSettings) {
      const access = await settingsAccess(message.type, message.password, sender.documentId);
      if (message.type === "protection-status") return protectionStatus();
      if (message.type === "change-protection") return applyProtection(message.name, message.action);
      if (message.type === "block-list") return blockListStatus();
      if (message.type === "change-block-list") return changeBlockList(message.action, message.hostname);
      if (message.type === "save-block-page") return saveBlockPage(message.settings);
      if (message.type === "filter-status") return filterStatus();
      if (message.type === "set-dns-filters") return changeFilters(message.selection);
      if (message.type === "confirm-filters") {
        const {remove} = await readyChange("filters");
        const {selection} = await filterStatus();
        await applyFilters(validateFilters(selection.filter(id => !remove.includes(id))));
        await finishChange("filters");
        return filterStatus();
      }
      if (message.type === "cancel-filters") {
        await cancelChange("filters");
        return filterStatus();
      }
      if (["save-exception", "remove-exception", "activate-exception", "cancel-exception"].includes(message.type)) {
        const result = await updateException(message.type, message.hostname, message.includeSubdomains);
        await syncEmbedRules();
        return result;
      }
      if (["lock-status","unlock","enable-lock","lock-now","disable-lock","keep-lock"].includes(message.type)) return access;
    }
    if (message.type === "cache-summary") return cacheSummary();
    if (message.type === "clear-allowed") {
      await clearChecks();
      return {};
    }
    if (profileActions.has(message.type)) {
      const data = await updateProfile(message);
      if (["setup-profile", "activate-change"].includes(message.type)) await clearChecks();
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
      const {endpoint, block, selection} = await sitePolicy(hostname);
      if (block) return listBlock;
      return checkFilters(endpoint, hostname, {selection});
    }
    throw new Error("Unknown request.");
  }
  const changesSettings = fromSettings || fromSetup || message.type === "block-tab";
  const response = changesSettings ? settingsQueue.then(handle) : handle();
  if (changesSettings) settingsQueue = response.catch(() => {});
  response.then(sendResponse, error => sendResponse({error: error.message}));
  return true;
});
