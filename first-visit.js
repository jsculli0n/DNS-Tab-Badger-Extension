// The persistent redirect rule is also the user's saved on/off setting.
const dnr = chrome.declarativeNetRequest;
const gateId = 1;
export const gatePage = chrome.runtime.getURL("checking.html");
export const webOrigins = ["http://*/*", "https://*/*"];
const localSuffixes = ["local","localhost","lan","internal","test","invalid","arpa","onion","home"];

export async function gateEnabled() {
  return Boolean(dnr && (await dnr.getDynamicRules()).some(rule => rule.id === gateId) &&
    await chrome.permissions.contains({origins:webOrigins}));
}

export async function toggleGate(enabled) {
  const changes = {removeRuleIds:[gateId]};
  if (enabled) {
    if (!await chrome.permissions.contains({origins:webOrigins})) throw Error("Allow website access to turn on first-visit protection.");
    changes.addRules = [{
      id:gateId, priority:1,
      action:{type:"redirect",redirect:{regexSubstitution:gatePage + "#\\0"}},
      condition:{
        regexFilter:"^https?://([a-z0-9-]+\\.)+[a-z][a-z0-9-]*\\.?(:[0-9]+)?/.*",
        excludedRequestDomains:localSuffixes, resourceTypes:["main_frame"], requestMethods:["get"]
      }
    }];
  }
  await dnr.updateDynamicRules(changes);
  if (!enabled) {
    const rules = await dnr.getSessionRules();
    if (rules.length) await dnr.updateSessionRules({removeRuleIds:rules.map(rule => rule.id)});
  }
  return {enabled};
}

// Each allowance is limited to a single tab, scheme, hostname, port and GET.
// Cross-origin redirects must pass the gate separately.
export async function permitResume(tabId, target) {
  const origin = new URL(target).origin;
  const id = tabId + 1;
  await dnr.updateSessionRules({removeRuleIds:[id], addRules:[{
    id, priority:2, action:{type:"allow"},
    condition:{urlFilter:"|" + origin + "/", tabIds:[tabId], initiatorDomains:[chrome.runtime.id], resourceTypes:["main_frame"], requestMethods:["get"]}
  }]});
}
export async function clearResume(tabId) {
  if (dnr && tabId >= 0) await dnr.updateSessionRules({removeRuleIds:[tabId + 1]});
}
