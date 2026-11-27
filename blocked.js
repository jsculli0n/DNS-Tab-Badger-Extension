const id = key => document.getElementById(key);
const preview = location.hash === "#preview";
const reasons = {
  blocked: "A filter blocked this site.",
  nxdomain: "A provider could not find this domain. No content block was confirmed.",
  refused: "A provider declined the lookup. No content block was confirmed.",
  unavailable: "The filters could not verify this site. Retry when your connection is ready."
};

const messages = [
  "Take a breath. You can choose where to go next.",
  "Give yourself a moment. There’s no rush.",
  "A short break is an option, too.",
  "You can close this tab and carry on with your day.",
  "One small choice is enough for this moment.",
  "If it helps, look away from the screen for a moment."
];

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
  id("encouragement").hidden = true;
  id("details").open = false;
  id("details").hidden = false;
  if (info.result === "blocked") {
    const message = id("encouragement");
    message.textContent = messages[Math.floor(Math.random() * messages.length)];
    message.hidden = false;
  }
  id("blocked-site").textContent = [info.hostname, info.provider].filter(Boolean).join(" · ");
  id("block-reason").textContent = preview ? "Preview only. No site was checked." : reasons[info.result];
  const title = preview ? "Block notice preview" : info.result === "blocked" ? "Site blocked" : "Site could not be verified";
  document.querySelector("h1").textContent = title;
  document.title = title + " · DNS Tab Badger";
  id("retry").hidden = preview || info.result === "blocked";
}
id("new-tab").addEventListener("click", async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
  } catch { id("retry-status").textContent = "Close this tab to leave the site."; }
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
    id("encouragement").hidden = true;
    id("block-reason").textContent = "This notice has expired. Visit the site again for a new check.";
  });
}
window.addEventListener("hashchange", refreshNotice);
refreshNotice();
