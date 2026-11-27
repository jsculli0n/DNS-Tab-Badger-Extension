import {setStatus} from "./result-view.js";

const id = key => document.getElementById(key);
const messages = {
  blocked: ["Site blocked", "A filter blocked this site."],
  nxdomain: ["Domain not found", "A provider could not find this domain. You can retry the lookup."],
  refused: ["Lookup refused", "A provider declined the lookup. You can retry or leave this site."],
  unavailable: ["Site could not be verified", "The filters could not verify this site. Retry when your connection is ready."],
  "check-error": ["Site check failed", "DNS Tab Badger couldn’t complete the check. You can retry or leave this site."]
};

async function send(type) {
  const response = await chrome.runtime.sendMessage({type});
  if (!response || response.error) throw new Error(response?.error || "Notice details unavailable.");
  return response;
}

function showNotice(state, title, reason) {
  id("notice-card").dataset.state = state;
  id("notice-title").textContent = title;
  id("block-reason").textContent = reason;
  document.title = title + " · DNS Tab Badger";
}

async function load() {
  const hash = location.hash;
  const preview = hash === "#preview";
  id("retry-status").textContent = "";
  id("retry").disabled = false;
  id("retry").hidden = true;
  id("details").hidden = true;
  id("details").open = false;
  id("blocked-site").textContent = "";
  id("close-tab").hidden = true;
  id("encouragement").hidden = true;
  showNotice("ready", "Site stopped", "Opening the notice…");
  const info = preview ? {hostname: "example.com", result: "blocked"} : await send("details");
  if (hash !== location.hash) return;
  const blocked = info.result === "blocked";
  id("encouragement").hidden = !blocked;
  id("close-tab").hidden = !blocked;
  id("details").hidden = false;
  id("blocked-site").textContent = [info.hostname, info.provider].filter(Boolean).join(" · ");
  const [title, reason] = preview ? ["Block notice preview", "Open Show details to see the example hostname."]
    : messages[info.result];
  showNotice(info.result, title, reason);
  id("retry").hidden = preview || blocked;
}
id("new-tab").addEventListener("click", async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
  } catch {
    setStatus(id("retry-status"), "Close this tab to leave the site.", "error");
  }
});
id("close-tab").addEventListener("click", async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.remove(tab.id);
  } catch {
    setStatus(id("retry-status"), "Use the browser’s close button to close this tab.", "error");
  }
});
id("retry").addEventListener("click", async () => {
  const hash = location.hash;
  id("retry").disabled = true;
  setStatus(id("retry-status"), "Checking again…", "checking");
  try {
    await send("retry");
  } catch (error) {
    if (hash !== location.hash) return;
    setStatus(id("retry-status"), error.message, "error");
    id("retry").disabled = false;
  }
});
function refreshNotice() {
  const hash = location.hash;
  load().catch(() => {
    if (hash !== location.hash) return;
    showNotice("unavailable", "Site notice unavailable", "Visit the site again for a fresh check.");
  });
}
window.addEventListener("hashchange", refreshNotice);
refreshNotice();
