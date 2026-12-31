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
  if (reason === "update") void cleanUpAfterUpdate().catch(logFailure("update the saved protections"));
});
chrome.alarms.onAlarm.addListener(({name}) => {
  if (name === approvalExpiryAlarm) void refreshApprovalRules().catch(logFailure("expire saved approvals"));
});
// Scripts in web pages never need the settings, the password verifier or a personal DNS address.
void chrome.storage.local.setAccessLevel({accessLevel: "TRUSTED_CONTEXTS"}).catch(logFailure("restrict storage access"));
void refreshApprovalRules().catch(logFailure("restore saved approvals"));
void syncRulesets().catch(logFailure("apply the search and YouTube rules"));
void syncEmbedRules().catch(logFailure("apply the embedded page rules"));

const pendingNavigation = new Map();

// Failures in background work reach the extension's own console. The browser keeps
// these entries, so the wording never includes a site.
function logFailure(task) {
  return error => console.warn(`DNS Tab Badger could not ${task}: ${error?.name ?? "Error"}`);
}

async function notify(message) {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: "icon.png",
    title: "DNS Tab Badger",
    message
  });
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
  blocked: ["NO", "Site blocked", colors.critical],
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

// A download or an empty reply leaves the tab on its page, so keep that page's result.
const replacedVerdicts = new Map();

async function rememberVerdict(tabId) {
  const key = "verdict:" + tabId;
  const verdict = (await chrome.storage.session.get(key))[key];
  if (verdict && !replacedVerdicts.has(tabId)) replacedVerdicts.set(tabId, verdict);
}

async function restoreVerdict(tabId) {
  const {url, pendingUrl} = await chrome.tabs.get(tabId);
  const verdict = replacedVerdicts.get(tabId);
  if (pendingUrl || !verdict || verdict.hostname !== siteHostname(url)) return;
  pendingNavigation.delete(tabId);
  replacedVerdicts.delete(tabId);
  await chrome.storage.session.set({["verdict:" + tabId]: verdict});
  await showBadge(tabId, verdict.state);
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
  void rememberVerdict(tabId).catch(() => {});
  void chrome.storage.session.remove(["notice:" + tabId, "verdict:" + tabId]).catch(() => {});
  const hostname = siteHostname(url);
  if (!hostname) return;

  const navigation = Symbol();
  pendingNavigation.set(tabId, navigation);
  const navigationIsCurrent = () => pendingNavigation.get(tabId) === navigation;
  const tabIsCurrent = async () => {
    const tab = await chrome.tabs.get(tabId);
    return navigationIsCurrent() && siteHostname(tab.pendingUrl || tab.url) === hostname;
  };
  try {
    // The browser may still report the previous URL before navigation commits.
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
  } catch (error) {
    const current = await tabIsCurrent().catch(() => null);
    if (!navigationIsCurrent() || current === false) return;
    logFailure("check a site")(error);
    void setHealth("check-error", {}, tabId, hostname);
    if (current) await stopTab(tabId, hostname, url, "check-error", "");
  } finally {
    if (navigationIsCurrent()) pendingNavigation.delete(tabId);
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
  replacedVerdicts.delete(details.tabId);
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
chrome.webNavigation.onErrorOccurred.addListener(({tabId, frameId, url, error}) => {
  if (frameId !== 0) return;
  if (!url.startsWith(gatePage + "#")) {
    if (error === "net::ERR_ABORTED") void restoreVerdict(tabId).catch(() => {});
    return;
  }
  void (async () => {
    if (!(await chrome.tabs.get(tabId)).incognito) return;
    pendingNavigation.delete(tabId);
    const {resume} = await checkFromGate(tabId, url, {fromBackground: true});
    if (resume) await chrome.tabs.update(tabId, {url: resume});
  })().catch(() => {});
});
chrome.tabs.onRemoved.addListener(tabId => {
  fragments.delete(tabId);
  replacedVerdicts.delete(tabId);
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
  void cleanDisabledGate().catch(logFailure("turn off First-visit protection"));
});

async function popupRequest(message) {
  const [active] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
  const address = active?.pendingUrl || active?.url || "";
  const id = active?.id;
  const onGate = address.startsWith(gatePage + "#");
  const host = siteHostname(onGate ? address.slice(gatePage.length + 1) : address);
  const verdictKey = "verdict:" + id;
  const noticeKey = "notice:" + id;
  const {[verdictKey]: verdict, [noticeKey]: notice} = await chrome.storage.session.get([verdictKey, noticeKey]);
  const onNotice = Boolean(notice) && address === noticePage + "#" + notice.token;
  switch (message.type) {
    case "tab-status": {
      const onPrivateNotice = address === privateNoticePage && Boolean(verdict);
      const matched = verdict && (onPrivateNotice || verdict.hostname === (onNotice ? notice.hostname : host));
      const state = host ? (onGate || pendingNavigation.has(id) ? "checking" : "unchecked") : "empty";
      const [lockEnabled, protections] = await Promise.all([settingsLocked(), protectionStatus().catch(() => null)]);
      return {verdict: matched ? verdict : {state, hostname: host}, onNotice: onNotice || onPrivateNotice,
        retryToken: onNotice && notice.retry ? notice.token : null,
        lockEnabled, protections, blockHost: host && !onGate && !lockEnabled ? blockHostname(host) : null};
    }
    case "check-tab":
      if (!host || onGate) throw new Error("There’s no website to check in this tab.");
      await checkNavigation({tabId: id, frameId: 0, url: address});
      return {};
    case "block-tab":
      if (await settingsLocked()) throw new Error("Unlock settings to block a site.");
      if (!host || onGate || blockHostname(host) !== message.hostname) throw new Error("This tab has moved on.");
      await changeBlockList("add", message.hostname);
      return {};
    case "retry":
      if (!onNotice || message.token !== notice.token) throw new Error("This tab has moved on.");
      return noticeRequest(message, active);
    default:
      throw new Error("Unknown request.");
  }
}

// The notice page and the popup can retry the site that a notice stopped.
async function noticeRequest({type}, tab) {
  const id = tab?.id;
  if (id == null) throw new Error("Tab unavailable.");
  const key = "notice:" + id;
  const notice = notices.get(id) || (await chrome.storage.session.get(key))[key];
  if (!notice || tab.url !== noticePage + "#" + notice.token) throw new Error("Notice details expired.");
  if (type === "details") return {hostname: notice.hostname, result: notice.result, provider: notice.provider};
  if (type !== "retry" || !notice.retry) throw new Error("Retry is unavailable.");
  const decision = await checkFromPage(id, tab.url, notice.hostname, true);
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

// Setup can add protection and choose filters. It cannot unlock settings.
async function setupRequest(message) {
  const locked = await settingsLocked();
  switch (message.type) {
    case "profile-status":
      return profileStatus();
    case "test-filters":
      return filtersAnswer();
    case "filter-status": {
      const {exceptionDelay} = await exceptionSettings();
      return {...await filterStatus(), locked, delayed: exceptionDelay.enabled};
    }
    case "set-dns-filters":
      if (locked) throw new Error("Unlock settings to change filters.");
      return changeFilters(message.selection);
    case "protection-status":
      return {...await protectionStatus(), locked};
    case "turn-on-protections":
      if (locked) throw new Error("Unlock settings to change protections.");
      for (const name of message.names) await applyProtection(name, "enable");
      return {...await protectionStatus(), locked};
    default:
      throw new Error("Unknown request.");
  }
}

async function settingsRequest(message, sender) {
  // This throws while settings are locked, except for reading the lock and unlocking.
  const access = await settingsAccess(message.type, message.password, sender.documentId);
  switch (message.type) {
    case "lock-status":
    case "unlock":
    case "enable-lock":
    case "lock-now":
    case "disable-lock":
    case "keep-lock":
      return access;
    case "protection-status":
      return protectionStatus();
    case "change-protection":
      return applyProtection(message.name, message.action);
    case "block-list":
      return blockListStatus();
    case "change-block-list":
      return changeBlockList(message.action, message.hostname);
    case "save-block-page":
      return saveBlockPage(message.settings);
    case "filter-status":
      return filterStatus();
    case "set-dns-filters":
      return changeFilters(message.selection);
    case "confirm-filters": {
      const {remove} = await readyChange("filters");
      const {selection} = await filterStatus();
      await applyFilters(validateFilters(selection.filter(id => !remove.includes(id))));
      await finishChange("filters");
      return filterStatus();
    }
    case "cancel-filters":
      await cancelChange("filters");
      return filterStatus();
    case "save-exception":
    case "remove-exception":
    case "activate-exception":
    case "cancel-exception": {
      const result = await updateException(message.type, message.hostname, message.includeSubdomains);
      await syncEmbedRules();
      return result;
    }
    case "profile-status":
      return profileStatus();
    case "verify-profile":
    case "schedule-change":
    case "cancel-change":
      return updateProfile(message);
    case "setup-profile":
    case "activate-change": {
      const data = await updateProfile(message);
      await clearChecks();
      await setHealth("ready");
      return data;
    }
    case "cache-summary":
      return cacheSummary();
    case "clear-allowed":
      await clearChecks();
      return {};
    case "test-notification":
      await notify("DNS Tab Badger notifications are working.");
      return {};
    case "check-domain": {
      const hostname = siteHostname(message.domain);
      if (!hostname) throw new Error("Enter a public website domain.");
      const {endpoint, block, selection} = await sitePolicy(hostname);
      return block ? listBlock : checkFilters(endpoint, hostname, {selection});
    }
    default:
      throw new Error("Unknown request.");
  }
}

// Each extension page can send only the requests its own handler lists. Messages
// from anywhere else, such as a page's frame, get no handler.
function requestHandler(message, sender) {
  const page = sender.url?.split("#")[0];
  const inTab = sender.tab?.id != null && sender.frameId === 0;
  if (page === gatePage && inTab) {
    if (message.type !== "first-visit-check") return null;
    return () => checkFromGate(sender.tab.id, sender.url);
  }
  if (page === noticePage) return () => noticeRequest(message, sender.tab);
  if (page === chrome.runtime.getURL("popup.html")) return () => popupRequest(message);
  if (page === chrome.runtime.getURL("setup.html")) return () => setupRequest(message);
  if (page === chrome.runtime.getURL("settings.html") && inTab && sender.documentId) {
    return () => settingsRequest(message, sender);
  }
  return null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handle = requestHandler(message, sender);
  if (!handle) return;
  const page = sender.url.split("#")[0];
  // Settings changes run one at a time. A site check only reads, and can take seconds.
  const inOrder = message.type === "block-tab" || (message.type !== "check-domain" &&
    ["settings.html", "setup.html"].some(name => page === chrome.runtime.getURL(name)));
  const response = inOrder ? settingsQueue.then(handle) : handle();
  if (inOrder) settingsQueue = response.catch(() => {});
  response.then(sendResponse, error => sendResponse({error: error.message}));
  return true;
});
