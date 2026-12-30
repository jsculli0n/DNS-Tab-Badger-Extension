import {exceptionHostname} from "./exceptions.js";
import {cancelChange, finishChange, pendingChanges, readyChange, requestChange} from "./pending-changes.js";

const storageKey = "blockedSites";
const changeKey = host => "block:" + host;
export const blockListLabel = "Your block list";

export async function blockedSites() {
  return (await chrome.storage.local.get(storageKey))[storageKey] ?? [];
}

// An entry covers its hostname and every subdomain.
export function matchingBlock(sites, hostname) {
  return sites?.find(site => hostname === site || hostname.endsWith("." + site)) ?? null;
}

export function blockHostname(value) {
  const host = exceptionHostname(value);
  const bare = host.replace(/^www\./, "");
  return bare.includes(".") ? bare : host;
}

export async function blockListStatus() {
  const [sites, changes] = await Promise.all([blockedSites(), pendingChanges()]);
  return {sites: sites.toSorted().map(host => ({host, pending: changes[changeKey(host)] ?? null}))};
}

export async function updateBlockList(action, value) {
  const sites = await blockedSites();
  if (action === "add") {
    const host = blockHostname(value);
    if (!sites.includes(host)) await chrome.storage.local.set({[storageKey]: [...sites, host]});
    await cancelChange(changeKey(host));
    return blockListStatus();
  }
  const key = changeKey(value);
  if (!sites.includes(value)) throw new Error("This site isn’t on your block list.");
  if (action === "request") await requestChange(key);
  else if (action === "cancel") await cancelChange(key);
  else if (action === "confirm") {
    await readyChange(key);
    await chrome.storage.local.set({[storageKey]: sites.filter(site => site !== value)});
    await finishChange(key);
  } else throw new Error("Unknown block list action.");
  return blockListStatus();
}
