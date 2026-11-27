const id = name => document.getElementById(name);
async function send(type, password) {
  const reply = await chrome.runtime.sendMessage({type,password});
  if (!reply || reply.error) throw Error(reply?.error || "Reopen settings and try again.");
  return reply;
}
let shown = false;
let revision = 0;
async function render() {
  const generation = ++revision;
  const {enabled,unlocked} = await send("lock-status");
  if (generation !== revision) return;
  if (!unlocked && shown) { location.reload(); return; }
  id("gate").hidden = unlocked;
  id("full-page").hidden = !unlocked;
  id("lock-state").textContent = enabled ? "Password set" : "Off";
  id("enable-lock").hidden = enabled;
  id("lock-actions").hidden = !enabled;
  if (unlocked) { shown = true; await import("./settings.js"); }
  else id("password").focus();
}
function errorMessage(error) { id("access-status").textContent = error.message; }
async function act(type, password) {
  try {
    await send(type,password);
    id("unlock").reset();
    id("enable-lock").reset();
    id("access-status").textContent = "";
    await render();
  } catch (error) { errorMessage(error); }
}
id("unlock").onsubmit = event => { event.preventDefault(); void act("unlock",id("password").value); };
id("enable-lock").onsubmit = event => {
  event.preventDefault();
  if (id("new-password").value !== id("repeat-password").value) { errorMessage(Error("The passwords do not match.")); return; }
  void act("enable-lock",id("new-password").value);
};
id("lock-now").onclick = () => act("lock-now");
id("disable-lock").onclick = () => { if (confirm("Remove the password and allow changes from any settings tab?")) void act("disable-lock"); };
chrome.storage.onChanged.addListener((changes,area) => {
  if ((area === "local" && changes.settingsLock) || (area === "session" && changes.unlockedSettingsDocument)) render().catch(errorMessage);
});
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
render().catch(errorMessage);
