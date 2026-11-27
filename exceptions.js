import {siteHostname} from "./dns.js";

let writes = Promise.resolve();

export function exceptionHostname(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (!/^[a-z0-9.-]+$/i.test(input)) throw new Error("Enter just the hostname, such as www.example.com.");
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
  const work = writes.then(async () => {
    const {exceptions = {}} = await chrome.storage.local.get("exceptions");
    if (type === "save-exception") {
      exceptions[host] = {active: true, includeSubdomains: includeSubdomains === true};
    } else if (type === "remove-exception") {
      delete exceptions[host];
    } else throw new Error("Unknown exception action.");
    await chrome.storage.local.set({exceptions});
    return {};
  });
  writes = work.catch(() => {});
  return work;
}
