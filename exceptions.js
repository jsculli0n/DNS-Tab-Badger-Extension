import {siteHostname} from "./dns.js";
import {hasLapsed, waitMs} from "./pending-changes.js";

const storageKeys = ["exceptions", "pendingExceptions", "exceptionDelay"];
let writes = Promise.resolve();

export async function exceptionSettings() {
  const {exceptions = {}, pendingExceptions = {}, exceptionDelay = {enabled: false}} =
    await chrome.storage.local.get(storageKeys);
  if (hasLapsed(exceptionDelay.disableAvailableAt)) delete exceptionDelay.disableAvailableAt;
  for (const [host, {availableAt}] of Object.entries(pendingExceptions)) {
    if (hasLapsed(availableAt)) delete pendingExceptions[host];
  }
  return {exceptions, pendingExceptions, exceptionDelay};
}

function saveSettings(change) {
  const work = writes.then(async () => {
    const settings = await exceptionSettings();
    const result = change(settings);
    await chrome.storage.local.set(settings);
    return result;
  });
  writes = work.catch(() => {});
  return work;
}

export function exceptionHostname(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!/^[a-z0-9._-]+$/i.test(input)) throw new Error("Enter just the hostname, such as www.example.com.");
  const host = siteHostname("https://" + input);
  if (!host || host !== input.toLowerCase().replace(/\.$/, "")) throw new Error("Enter a public website hostname.");
  return host;
}

export function matchingException(exceptions, hostname) {
  if (exceptions?.[hostname]?.active) return hostname;
  const labels = hostname.split(".");
  for (let i = 1; i < labels.length - 1; i++) {
    const parent = exceptions?.[labels.slice(i).join(".")];
    if (parent?.active && parent.includeSubdomains === true) return labels.slice(i).join(".");
  }
  return null;
}

export function updateException(type, value, includeSubdomains = false) {
  const host = exceptionHostname(value);
  const widerScope = includeSubdomains === true;
  return saveSettings(({exceptions, pendingExceptions, exceptionDelay}) => {
    const active = exceptions[host];
    const pending = pendingExceptions[host];
    switch (type) {
      case "save-exception": {
        if (active?.active && Boolean(active.includeSubdomains) === widerScope) return {};
        const widensAccess = !active?.active || widerScope;
        if (widensAccess && pending) {
          if (pending.includeSubdomains !== widerScope) throw new Error("Cancel the pending request before changing its scope.");
          return {availableAt: pending.availableAt};
        }
        if (widensAccess && exceptionDelay.enabled) {
          const availableAt = Date.now() + waitMs;
          pendingExceptions[host] = {includeSubdomains: widerScope, availableAt};
          return {availableAt};
        }
        exceptions[host] = {active: true, includeSubdomains: widerScope};
        delete pendingExceptions[host];
        return {};
      }
      case "activate-exception":
        if (!Number.isFinite(pending?.availableAt) || Date.now() < pending.availableAt) {
          throw new Error("This exception request is not ready to apply.");
        }
        exceptions[host] = {active: true, includeSubdomains: pending.includeSubdomains};
        delete pendingExceptions[host];
        return {};
      case "cancel-exception":
        delete pendingExceptions[host];
        return {};
      case "remove-exception":
        delete exceptions[host];
        delete pendingExceptions[host];
        return {};
      default:
        throw new Error("Unknown exception action.");
    }
  });
}

export function updateExceptionDelay(action) {
  return saveSettings(settings => {
    const {exceptionDelay} = settings;
    switch (action) {
      case "enable":
        settings.exceptionDelay = {enabled: true};
        break;
      case "request-disable":
        if (!exceptionDelay.enabled) throw new Error("Commitment mode is already off.");
        exceptionDelay.disableAvailableAt ??= Date.now() + waitMs;
        break;
      case "cancel-disable":
        delete exceptionDelay.disableAvailableAt;
        break;
      case "confirm-disable":
        if (!Number.isFinite(exceptionDelay.disableAvailableAt) || Date.now() < exceptionDelay.disableAvailableAt) {
          throw new Error("The 24-hour wait to turn off Commitment mode is still in progress.");
        }
        settings.exceptionDelay = {enabled: false};
        break;
      default:
        throw new Error("Unknown Commitment mode action.");
    }
    return settings.exceptionDelay;
  });
}
