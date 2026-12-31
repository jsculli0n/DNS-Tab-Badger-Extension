import {localSuffixes} from "./dns.js";

// The persistent redirect rule is also the user's saved on/off setting.
const dnr = chrome.declarativeNetRequest;
const gateId = 1;
const approvalPriority = 3;
export const approvalLimit = 128;
export const approvalExpiryAlarm = "first-visit-approval-expiry";
// Rules for embedded pages, kept clear of approvals and tab-based resume rules.
export const embedRuleIds = [2_000_000_001, 2_000_000_002];
const resolverOrigins = chrome.runtime.getManifest().host_permissions;
export const gatePage = chrome.runtime.getURL("checking.html");
export const webOrigins = ["http://*/*", "https://*/*"];
// An address can carry a user name and password before its hostname. Rules that
// overlook them let https://name@site.example/ around the check.
const addressStart = "^https?://([^/?#@]*@)?";
const hostRule = hostname => addressStart + hostname.replaceAll(".", "\\.") + "\\.?(:[0-9]+)?/";
let ruleChanges = Promise.resolve();

function updateRules(change) {
  const next = ruleChanges.then(change);
  ruleChanges = next.catch(() => {});
  return next;
}

async function hasGateRule() {
  return Boolean(dnr && (await dnr.getDynamicRules()).some(rule => rule.id === gateId));
}

async function grantedWebOrigins() {
  const granted = await Promise.all(webOrigins.map(origin => chrome.permissions.contains({origins: [origin]})));
  return webOrigins.filter((origin, index) => granted[index]);
}

export async function gateStatus() {
  const [hasRule, origins] = await Promise.all([hasGateRule(), grantedWebOrigins()]);
  const enabled = hasRule && origins.length === webOrigins.length;
  return {enabled, releasable: !enabled && origins.length > 0 && !await accessInUse()};
}

// Strict search, YouTube Restricted Mode and embedded page checks share the website access.
async function accessInUse() {
  const {protections = {}} = await chrome.storage.local.get("protections");
  return Object.values(protections).includes(true);
}

export async function gateEnabled() {
  return await hasGateRule() && await chrome.permissions.contains({origins:webOrigins});
}

async function releaseWebAccess() {
  if (await accessInUse()) return;
  try {
    const origins = await grantedWebOrigins();
    if (!origins.length) return;
    await chrome.permissions.remove({origins});
    if (!(await grantedWebOrigins()).length) return;
  } catch {
    // The rules are already off. Settings can retry releasing access.
  }
  throw new Error("First-visit protection is off. Website access couldn’t be released. Try again.");
}

async function turnOffGate() {
  await dnr.updateDynamicRules({removeRuleIds:[gateId]});
  const rules = (await dnr.getSessionRules()).filter(({id}) => !embedRuleIds.includes(id));
  if (rules.length) await dnr.updateSessionRules({removeRuleIds:rules.map(rule => rule.id)});
  await chrome.alarms.clear(approvalExpiryAlarm);
  const hadResolverAccess = await chrome.permissions.contains({origins: resolverOrigins});
  let reloading;
  try {
    await releaseWebAccess();
  } finally {
    reloading = hadResolverAccess && !await chrome.permissions.contains({origins: resolverOrigins});
    if (reloading) {
      // Chromium can drop narrower resolver grants with the HTTPS wildcard.
      // Reload to restore the manifest grants after returning the toggle result.
      setTimeout(() => chrome.runtime.reload(), 200);
    }
  }
  return reloading;
}

const gateRule = {
  id:gateId, priority:1,
  action:{type:"redirect",redirect:{regexSubstitution:gatePage + "#\\0"}},
  condition:{
    regexFilter:addressStart + "([a-z0-9_-]+\\.)+[a-z][a-z0-9-]*\\.?(:[0-9]+)?/.*",
    excludedRequestDomains:localSuffixes, resourceTypes:["main_frame"], requestMethods:["get"]
  }
};

export function cleanDisabledGate({upgrade = false} = {}) {
  return updateRules(async () => {
    if (await gateEnabled()) {
      // The saved rule outlives the version that created it.
      if (upgrade) await dnr.updateDynamicRules({removeRuleIds:[gateId], addRules:[gateRule]});
    } else if (upgrade || await hasGateRule()) {
      await turnOffGate();
    }
  });
}

export function releaseUnusedAccess() {
  return updateRules(async () => await gateEnabled() ? false : turnOffGate());
}

export function toggleGate(enabled) {
  return updateRules(async () => {
    if (!enabled) {
      const reloading = await turnOffGate();
      return {...await gateStatus(), ...(reloading && {reloading})};
    }
    if (await gateEnabled()) return gateStatus();
    if (!await chrome.permissions.contains({origins:webOrigins})) {
      throw Error("Allow website access to turn on first-visit protection.");
    }
    try {
      await dnr.updateDynamicRules({removeRuleIds:[gateId], addRules:[gateRule]});
    } catch {
      await releaseWebAccess();
      throw new Error("First-visit protection couldn’t be turned on. Try again.");
    }
    return gateStatus();
  });
}

// Session rules let verified hosts load directly before the service worker runs.
export function syncApprovalRules(readApprovals) {
  return updateRules(async () => {
    if (!await gateEnabled()) return;
    const now = Date.now();
    const approvals = (await readApprovals()).filter(({until}) => until > now);
    const expires = Math.min(...approvals.map(({until}) => until));
    const alarm = await chrome.alarms.get(approvalExpiryAlarm);
    if (approvals.length && alarm?.scheduledTime !== expires) {
      await chrome.alarms.create(approvalExpiryAlarm, {when: expires});
    }
    const rules = await dnr.getSessionRules();
    const wanted = new Set(approvals.map(({hostname}) => hostRule(hostname)));
    // Keep rules that still apply, so one new approval does not rewrite the rest.
    const usedIds = new Set();
    const removeRuleIds = [];
    for (const {id, priority, condition} of rules) {
      if (priority !== approvalPriority) continue;
      if (wanted.delete(condition.regexFilter)) usedIds.add(id);
      else removeRuleIds.push(id);
    }
    let id = 0;
    const addRules = [...wanted].map(regexFilter => {
      do id++; while (usedIds.has(id));
      return {
        id, priority:approvalPriority, action:{type:"allow"},
        condition:{regexFilter, resourceTypes:["main_frame"], requestMethods:["get"]}
      };
    });
    if (removeRuleIds.length || addRules.length) {
      await dnr.updateSessionRules({removeRuleIds, addRules});
    }
    if (!approvals.length && alarm) await chrome.alarms.clear(approvalExpiryAlarm);
  });
}

// A one-time resume is scoped to the checking tab and the original origin.
// The background resumes private tabs, where the checking page cannot load.
export function permitResume(tabId, target, {fromBackground = false} = {}) {
  const {protocol, host} = new URL(target);
  const originRule = "^" + protocol + "//([^/?#@]*@)?" + host.replaceAll(".", "\\.") + "/";
  const id = tabId + approvalLimit + 1;
  return updateRules(async () => {
    if (!await gateEnabled()) throw new Error("First-visit protection is off. Reopen the destination to continue.");
    await dnr.updateSessionRules({removeRuleIds:[id], addRules:[{
      id, priority:2, action:{type:"allow"},
      condition:{regexFilter:originRule, tabIds:[tabId], ...(!fromBackground && {initiatorDomains:[chrome.runtime.id]}), resourceTypes:["main_frame"], requestMethods:["get"]}
    }]});
  });
}
export function clearResume(tabId) {
  return updateRules(async () => {
    if (dnr && tabId >= 0) await dnr.updateSessionRules({removeRuleIds:[tabId + approvalLimit + 1]});
  });
}
