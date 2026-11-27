// The persistent redirect rule is also the user's saved on/off setting.
const dnr = chrome.declarativeNetRequest;
const gateId = 1;
const resolverOrigins = chrome.runtime.getManifest().host_permissions;
export const gatePage = chrome.runtime.getURL("checking.html");
export const webOrigins = ["http://*/*", "https://*/*"];
const localSuffixes = ["local","localhost","lan","internal","test","invalid","arpa","onion","home"];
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
  return {enabled: hasRule && origins.length === webOrigins.length, websiteAccess: origins.length > 0};
}

export async function gateEnabled() {
  return await hasGateRule() && await chrome.permissions.contains({origins:webOrigins});
}

async function releaseWebAccess() {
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
  const rules = await dnr.getSessionRules();
  if (rules.length) await dnr.updateSessionRules({removeRuleIds:rules.map(rule => rule.id)});
  const hadResolverAccess = await chrome.permissions.contains({origins: resolverOrigins});
  let reloading = false;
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

export function cleanDisabledGate({upgrade = false} = {}) {
  return updateRules(async () => {
    if ((upgrade || await hasGateRule()) && !await gateEnabled()) await turnOffGate();
  });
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
    const rule = {
      id:gateId, priority:1,
      action:{type:"redirect",redirect:{regexSubstitution:gatePage + "#\\0"}},
      condition:{
        regexFilter:"^https?://([a-z0-9-]+\\.)+[a-z][a-z0-9-]*\\.?(:[0-9]+)?/.*",
        excludedRequestDomains:localSuffixes, resourceTypes:["main_frame"], requestMethods:["get"]
      }
    };
    try {
      await dnr.updateDynamicRules({removeRuleIds:[gateId], addRules:[rule]});
    } catch {
      await releaseWebAccess();
      throw new Error("First-visit protection couldn’t be turned on. Try again.");
    }
    return gateStatus();
  });
}

// Each allowance is limited to a single tab, scheme, hostname, port and GET.
// Cross-origin redirects must pass the gate separately.
export function permitResume(tabId, target) {
  const origin = new URL(target).origin;
  const id = tabId + 1;
  return updateRules(async () => {
    if (!await gateEnabled()) throw new Error("First-visit protection is off. Reopen the destination to continue.");
    await dnr.updateSessionRules({removeRuleIds:[id], addRules:[{
      id, priority:2, action:{type:"allow"},
      condition:{urlFilter:"|" + origin + "/", tabIds:[tabId], initiatorDomains:[chrome.runtime.id], resourceTypes:["main_frame"], requestMethods:["get"]}
    }]});
  });
}
export function clearResume(tabId) {
  return updateRules(async () => {
    if (dnr && tabId >= 0) await dnr.updateSessionRules({removeRuleIds:[tabId + 1]});
  });
}
