import {lookup} from "./dns.js";
import {endpointUrl, personalProviderId, personalProviders} from "./providers.js";

const waitMs = 24 * 60 * 60 * 1000;
let updating = false;

// Clear test targets saved by older versions without querying them.
const migration = (async () => {
  const {settings} = await chrome.storage.local.get("settings");
  if (!settings || !("testDomains" in settings || settings.pending?.testDomains)) return;
  delete settings.testDomains;
  if (settings.pending) delete settings.pending.testDomains;
  await chrome.storage.local.set({settings});
})();

export async function profileStatus() {
  await migration;
  const {settings} = await chrome.storage.local.get("settings");
  return {
    activeName: settings?.name || "Current profile",
    pendingName: settings?.pending?.name || "Requested profile",
    activeProvider: personalProviderId(settings?.endpoint),
    pendingProvider: personalProviderId(settings?.pending?.endpoint),
    configured: Boolean(settings?.endpoint),
    verifiedAt: settings?.verifiedAt ?? null,
    availableAt: settings?.pending?.availableAt ?? null
  };
}

async function checkConnection(endpoint) {
  const provider = personalProviders[personalProviderId(endpoint)]?.name ?? "Personal DNS";
  const result = await lookup(endpoint, "example.com").catch(error =>
    error.name === "TimeoutError" ? "timeout" : "unavailable");
  if (result === "allowed") return;
  const message = result === "timeout" ? `${provider} timed out.` : result === "unavailable"
    ? `Couldn’t get a DNS reply from ${provider}. Check the endpoint and whether your network can reach it.`
    : `${provider} didn’t return a usable address for example.com. Check the profile’s rules for that domain.`;
  throw new Error(message);
}

export async function updateProfile(message) {
  if (updating) throw new Error("A profile change or check is in progress. Try again shortly.");
  updating = true;
  try {
    await migration;
    const {settings = {}} = await chrome.storage.local.get("settings");
    if (message.type === "cancel-change") {
      const {pending, ...active} = settings;
      await chrome.storage.local.set({settings: active});
    } else if (message.type === "activate-change") {
      const change = settings.pending;
      if (!change || Date.now() < change.availableAt) {
        throw new Error("The profile change is not ready. Your current profile is still active.");
      }
      await checkConnection(change.endpoint);
      await chrome.storage.local.set({settings: {
        endpoint: change.endpoint, name: change.name || "Current profile", verifiedAt: Date.now()
      }});
    } else {
      const endpoint = message.type === "verify-profile"
        ? settings.endpoint
        : endpointUrl(message.endpoint, message.provider);
      if (!endpoint) throw new Error("Set up a personal DNS profile first.");
      if (message.type === "schedule-change" &&
          (!settings.endpoint || endpoint === settings.endpoint || settings.pending)) {
        throw new Error("Enter a different endpoint and cancel any pending change first.");
      }
      if (message.type === "setup-profile" && settings.endpoint) {
        throw new Error("This installation already has an active profile.");
      }
      await checkConnection(endpoint);
      const name = (message.name || "").trim().slice(0, 48) || (settings.endpoint ? "Requested profile" : "My profile");
      const updated = message.type === "schedule-change"
        ? {...settings, pending: {endpoint, name, availableAt: Date.now() + waitMs}}
        : {...settings, endpoint, name: message.type === "verify-profile" ? settings.name : name, verifiedAt: Date.now()};
      await chrome.storage.local.set({settings: updated});
    }
    return profileStatus();
  } finally {
    updating = false;
  }
}
