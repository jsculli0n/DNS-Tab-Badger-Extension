const id = key => document.getElementById(key);
const preview = location.hash === "#preview";
const reasons = {
  blocked: "A filter blocked this site.",
  nxdomain: "A provider could not find this domain. No content block was confirmed.",
  refused: "A provider declined the lookup. No content block was confirmed.",
  unavailable: "The filters could not verify this site. Retry when your connection is ready.",
  "check-error": "DNS Tab Badger couldn’t complete the check. You can retry or leave this site."
};

async function send(type) {
  const response = await chrome.runtime.sendMessage({type});
  if (!response || response.error) throw new Error(response?.error || "Notice details unavailable.");
  return response;
}

async function load() {
  const hash = location.hash;
  id("retry-status").textContent = "";
  id("retry").disabled = false;
  const info = preview ? {hostname: "example.com", result: "blocked"} : await send("details");
  if (hash !== location.hash) return;
  const blocked = info.result === "blocked";
  id("encouragement").hidden = !blocked;
  id("close-tab").hidden = !blocked;
  id("details").open = false;
  id("details").hidden = false;
  id("blocked-site").textContent = [info.hostname, info.provider].filter(Boolean).join(" · ");
  id("block-reason").textContent = preview ? "Preview only. No site was checked." : reasons[info.result];
  const title = preview ? "Block notice preview" : blocked ? "Site blocked" :
    info.result === "check-error" ? "Site check failed" : "Site could not be verified";
  document.querySelector("h1").textContent = title;
  document.title = title + " · DNS Tab Badger";
  id("retry").hidden = preview || blocked;
}
id("new-tab").addEventListener("click", async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
  } catch { id("retry-status").textContent = "Close this tab to leave the site."; }
});
id("close-tab").addEventListener("click", async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.remove(tab.id);
  } catch { id("retry-status").textContent = "Use the browser’s close button to close this tab."; }
});
id("retry").addEventListener("click", async () => {
  id("retry").disabled = true;
  try {
    await send("retry");
  } catch (error) {
    id("retry-status").textContent = error.message;
    id("retry").disabled = false;
  }
});
function refreshNotice() {
  const hash = location.hash;
  load().catch(() => {
    if (hash !== location.hash) return;
    id("details").hidden = true;
    id("retry").hidden = true;
    id("close-tab").hidden = true;
    id("encouragement").hidden = true;
    id("block-reason").textContent = "This notice has expired. Visit the site again for a new check.";
  });
}
window.addEventListener("hashchange", refreshNotice);
refreshNotice();
