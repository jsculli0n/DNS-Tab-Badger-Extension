import {blockListLabel} from "./block-list.js";
import {contactLink, readBlockPage, readBlockPagePreview} from "./block-page.js";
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

const encouragement = id("encouragement").textContent;
let pauseTimer;

function endPause() {
  clearInterval(pauseTimer);
  id("pause-panel").hidden = true;
}

async function showPersonalPage(draft) {
  const {message, destination, contactName, contact, pause} = await (draft ? readBlockPagePreview() : readBlockPage());
  id("encouragement").textContent = message || encouragement;
  id("destination").hidden = !destination;
  if (destination) {
    id("destination").textContent = "Go to " + new URL(destination).hostname.replace(/^www\./, "");
    id("destination").onclick = () => location.assign(destination);
  }
  id("contact").hidden = !contact;
  if (contact) {
    id("contact").textContent = contactName ? `Contact ${contactName} · ${contact}` : `Contact ${contact}`;
    id("contact").href = contactLink(contact);
  }
  id("pause").hidden = !pause;
  id("support").hidden = !pause && !contact;
}

id("pause").addEventListener("click", () => {
  endPause();
  const ends = Date.now() + 60_000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
    id("pause-time").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (left) return;
    clearInterval(pauseTimer);
    id("pause-text").textContent = "That’s a minute. Choose where you’d like to go next.";
  };
  id("pause-panel").hidden = false;
  id("pause-text").textContent = "Breathe slowly. You don’t need to decide anything right now.";
  tick();
  pauseTimer = setInterval(tick, 250);
});

async function load() {
  const hash = location.hash;
  const preview = hash.startsWith("#preview");
  id("retry-status").textContent = "";
  id("retry").disabled = false;
  id("retry").hidden = true;
  id("details").hidden = true;
  id("details").open = false;
  id("blocked-site").textContent = "";
  id("close-tab").hidden = true;
  id("encouragement").hidden = true;
  id("destination").hidden = true;
  id("support").hidden = true;
  endPause();
  showNotice("ready", "Site stopped", "Opening the notice…");
  const info = preview ? {hostname: "example.com", result: "blocked"} : await send("details");
  if (hash !== location.hash) return;
  const blocked = info.result === "blocked";
  if (blocked) await showPersonalPage(hash === "#preview-draft").catch(() => {});
  if (hash !== location.hash) return;
  id("encouragement").hidden = !blocked;
  id("close-tab").hidden = !blocked;
  id("details").hidden = false;
  id("blocked-site").textContent = [info.hostname, info.provider].filter(Boolean).join(" · ");
  const [title, reason] = preview ? ["Block notice preview", "Open Show details to see the example hostname."]
    : info.provider === blockListLabel ? ["Site blocked", "This site is on your own block list."] : messages[info.result];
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
