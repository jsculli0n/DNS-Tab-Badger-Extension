import {exceptionSettings, updateExceptionDelay} from "./exceptions.js";
import {cleanDisabledGate, gateStatus, releaseUnusedAccess, toggleGate, webOrigins} from "./first-visit.js";
import {cancelChange, finishChange, pendingChange, readyChange, requestChange} from "./pending-changes.js";

// Optional protections that run on website access. Rulesets are listed in the manifest.
const rulesets = {strictSearch: "strict-search", youtube: "youtube-restricted"};
export const optionalProtections = [...Object.keys(rulesets), "embeds"];
const storageKey = "protections";

export async function protectionEnabled(name) {
  return (await chrome.storage.local.get(storageKey))[storageKey]?.[name] === true;
}

async function save(name, enabled) {
  const {protections = {}} = await chrome.storage.local.get(storageKey);
  await chrome.storage.local.set({[storageKey]: {...protections, [name]: enabled}});
}

// The browser resets enabled rulesets when the extension updates, so apply the saved choice.
export async function syncRulesets() {
  const {protections = {}} = await chrome.storage.local.get(storageKey);
  const active = await chrome.declarativeNetRequest.getEnabledRulesets();
  const enableRulesetIds = [];
  const disableRulesetIds = [];
  for (const [name, id] of Object.entries(rulesets)) {
    const wanted = protections[name] === true;
    if (wanted && !active.includes(id)) enableRulesetIds.push(id);
    if (!wanted && active.includes(id)) disableRulesetIds.push(id);
  }
  if (enableRulesetIds.length || disableRulesetIds.length) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({enableRulesetIds, disableRulesetIds});
  }
}

export async function protectionStatus() {
  const {protections = {}} = await chrome.storage.local.get(storageKey);
  const {exceptionDelay} = await exceptionSettings();
  const {enabled, releasable} = await gateStatus();
  const status = {
    firstVisit: {enabled, releasable, pending: await pendingChange("firstVisit")},
    commitment: {enabled: exceptionDelay.enabled, pending: exceptionDelay.disableAvailableAt
      ? {availableAt: exceptionDelay.disableAvailableAt} : null}
  };
  const access = await chrome.permissions.contains({origins: webOrigins});
  for (const name of optionalProtections) {
    const on = protections[name] === true;
    status[name] = {enabled: on, needsAccess: on && !access, pending: await pendingChange(name)};
  }
  return status;
}

async function turnOn(name) {
  if (name === "firstVisit") {
    await toggleGate(true);
  } else {
    if (!await chrome.permissions.contains({origins: webOrigins})) {
      throw new Error("Allow website access to turn on this protection.");
    }
    await save(name, true);
    await syncRulesets();
  }
  await cancelChange(name);
}

async function turnOff(name) {
  await readyChange(name);
  let reloading;
  if (name === "firstVisit") {
    ({reloading} = await toggleGate(false));
  } else {
    await save(name, false);
    await syncRulesets();
    reloading = await releaseUnusedAccess();
  }
  await finishChange(name);
  return reloading;
}

export async function changeProtection(name, action) {
  if (name === "commitment") {
    const actions = {enable: "enable", request: "request-disable", confirm: "confirm-disable", cancel: "cancel-disable"};
    await updateExceptionDelay(actions[action]);
    return protectionStatus();
  }
  if (name !== "firstVisit" && !optionalProtections.includes(name)) throw new Error("Unknown protection.");
  let reloading;
  switch (action) {
    case "enable":
      await turnOn(name);
      break;
    case "request": {
      if (!(await protectionStatus())[name].enabled) throw new Error("This protection is already off.");
      await requestChange(name);
      break;
    }
    case "confirm":
      reloading = await turnOff(name);
      break;
    case "cancel":
      await cancelChange(name);
      break;
    case "release":
      if (name !== "firstVisit" || (await gateStatus()).enabled) throw new Error("Website access is in use.");
      reloading = await releaseUnusedAccess();
      break;
    default:
      throw new Error("Unknown protection action.");
  }
  return {...await protectionStatus(), ...(reloading && {reloading})};
}

export function cleanUpAfterUpdate() {
  return Promise.all([cleanDisabledGate({upgrade: true}), syncRulesets()]);
}
