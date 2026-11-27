import {checkSite, providerResponded} from "./allowed-cache.js";
import {lookup, shouldBlock} from "./dns.js";
import {extraFilters, publicFilters} from "./providers.js";

const customProvider = "Custom Control D";
export function checkFilters(customEndpoint, hostname, {fresh = true, selection} = {}) {
  const extras = extraFilters(selection);
  const filters = publicFilters.filter(({id, required}) => required || extras.includes(id));
  if (customEndpoint) filters.unshift({name: customProvider, endpoint: customEndpoint});
  const key = JSON.stringify([customEndpoint || "", hostname, extras]);
  return checkSite(key, fresh, () => queryProviders(filters, customEndpoint, hostname));
}

function queryProviders(filters, customEndpoint, hostname) {
  // A definite block can stop navigation while slower lookups finish.
  return new Promise(resolve => {
    let remaining = filters.length;
    const unavailable = [];
    const answers = Object.fromEntries(filters.map(({name}) => [name, "pending"]));
    let ambiguous;
    for (const {name: provider, endpoint, blockAddresses} of filters) {
      lookup(endpoint, hostname, blockAddresses).catch(() => "unavailable").then(result => {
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
