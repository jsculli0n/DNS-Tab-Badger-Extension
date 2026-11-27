import {checkSite, providerResponded} from "./allowed-cache.js";
import {lookup, shouldBlock} from "./dns.js";

const customProvider = "Custom Control D";
const publicFilters = [
  ["Control D Family Friendly", "https://freedns.controld.com/family"],
  ["CleanBrowsing Family", "https://doh.cleanbrowsing.org/doh/family-filter/"],
  ["Cloudflare Families", "https://family.cloudflare-dns.com/dns-query"],
  ["AdGuard Family", "https://family.adguard-dns.com/dns-query"]
];

export function checkFilters(customEndpoint, hostname, {fresh = true} = {}) {
  const filters = customEndpoint
    ? [[customProvider, customEndpoint], ...publicFilters]
    : publicFilters;
  return checkSite(JSON.stringify([customEndpoint || "", hostname]), fresh, () => queryProviders(filters, customEndpoint, hostname));
}

function queryProviders(filters, customEndpoint, hostname) {
  // A definite block can stop navigation while slower lookups finish.
  return new Promise(resolve => {
    let remaining = filters.length;
    const unavailable = [];
    const answers = Object.fromEntries(filters.map(([name]) => [name, "pending"]));
    let ambiguous;
    for (const [provider, endpoint] of filters) {
      lookup(endpoint, hostname).catch(() => "unavailable").then(result => {
        answers[provider] = result;
        if (result === "unavailable") unavailable.push(provider);
        else providerResponded(provider);
        if (result === "blocked") {
          resolve({result, provider, unavailable: [...unavailable], answers: {...answers}});
        } else if (shouldBlock(result)) {
          ambiguous ??= {result, provider};
        }
        if (--remaining !== 0) return;

        const approvals = Object.keys(answers).filter(name => answers[name] === "allowed");
        const verified = customEndpoint ? answers[customProvider] === "allowed" : approvals.length > 0;
        const decision = verified
          ? {result: "allowed", provider: approvals.length === 1 ? approvals[0] : "", allCached: false}
          : {result: "unavailable", provider: customEndpoint ? customProvider : Object.keys(answers).join(", ")};
        resolve({...(ambiguous ?? decision), unavailable, answers: {...answers}});
      });
    }
  });
}
