import {ask, askAgain} from "./confirm.js";
import {formatTime, setStatus} from "./result-view.js";

const id = name => document.getElementById(name);
const accessPage = id("access-page");
const settingsPage = id("full-page");
const lockPage = id("gate");
const unlockStatus = id("unlock-status");
const lockFeedback = id("lock-feedback");
const actionButtons = [...document.querySelectorAll("#unlock button, #enable-lock button, #lock-actions button")];

async function send(type, password) {
  const reply = await chrome.runtime.sendMessage({type,password});
  if (!reply || reply.error) throw Error(reply?.error || "Reopen settings and try again.");
  return reply;
}
let shown = false;
let waitOver = false;
let actionInProgress = false;
let revision = 0;
async function render() {
  const generation = ++revision;
  const {enabled,unlocked,pending} = await send("lock-status");
  if (generation !== revision) return;
  if (!unlocked && shown) { location.reload(); return; }
  const openingLockPage = lockPage.hidden;
  lockPage.hidden = unlocked;
  accessPage.hidden = unlocked;
  settingsPage.hidden = !unlocked;
  id("access-status").textContent = "";
  setStatus(id("lock-state"), enabled ? "Password set" : "Off", enabled ? "on" : "ready");
  id("lock-settings-toggle").textContent = enabled ? "Manage" : "Set password";
  id("enable-lock").hidden = enabled;
  id("lock-actions").hidden = !enabled;
  id("keep-lock").hidden = !pending;
  waitOver = Boolean(pending) && Date.now() >= pending.availableAt;
  setStatus(id("lock-wait"), !pending ? "" : Date.now() < pending.availableAt
    ? `Commitment mode is on. You can remove the password after ${formatTime(pending.availableAt)}.`
    : "The wait is over. Choose Remove password to finish, or the request lapses after a day.", "waiting");
  if (unlocked) { shown = true; await import("./settings.js"); }
  else if (openingLockPage) id("password").focus();
}
function showAccessError(error) {
  settingsPage.hidden = true;
  lockPage.hidden = true;
  accessPage.hidden = false;
  setStatus(id("access-status"), error.message, "error");
}

async function act(type, password) {
  if (actionInProgress) return;
  actionInProgress = true;
  for (const button of actionButtons) button.disabled = true;
  const feedback = type === "unlock" ? unlockStatus : lockFeedback;
  setStatus(feedback, type === "unlock" ? "Checking password…" : "Saving change…", "checking");
  try {
    const {availableAt} = await send(type,password);
    id("unlock").reset();
    id("enable-lock").reset();
    feedback.textContent = "";
    await render();
    if (type === "unlock") document.querySelector(".settings-tabs [aria-selected=true]").focus();
    if (type === "disable-lock" && !availableAt) {
      setStatus(lockFeedback, "Settings password removed.", "ok");
      id("new-password").focus();
    }
  } catch (error) {
    setStatus(feedback, error.message, "error");
    if (type === "unlock") {
      id("password").focus();
      id("password").select();
    }
  } finally {
    for (const button of actionButtons) button.disabled = false;
    actionInProgress = false;
  }
}
id("unlock").onsubmit = event => {
  event.preventDefault();
  void act("unlock", id("password").value);
};
id("enable-lock").onsubmit = event => {
  event.preventDefault();
  if (id("new-password").value !== id("repeat-password").value) {
    setStatus(lockFeedback, "The passwords do not match.", "error");
    id("repeat-password").focus();
    return;
  }
  void act("enable-lock", id("new-password").value);
};
id("lock-now").onclick = () => void act("lock-now");
id("keep-lock").onclick = () => void act("keep-lock");
id("disable-lock").onclick = async () => {
  const warning = "Anyone using this browser profile will be able to change your filters and exceptions.";
  const agreed = waitOver ? askAgain("Still want to remove the password?", warning, "Remove password")
    : ask({title: "Remove the settings password?", text: warning, confirm: "Remove password"});
  if (await agreed) void act("disable-lock");
};
chrome.storage.onChanged.addListener((changes,area) => {
  if (actionInProgress) return;
  if ((area === "local" && (changes.settingsLock || changes.pendingChanges)) || (area === "session" && changes.unlockedSettingsDocument)) {
    void render().catch(showAccessError);
  }
});
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
void render().catch(showAccessError);
