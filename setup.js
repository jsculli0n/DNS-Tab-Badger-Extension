import {setStatus} from "./result-view.js";

const byId = id => document.getElementById(id);
const sections = [...document.querySelectorAll("main section")];
const steps = [...byId("progress").children];
const controls = [...document.querySelectorAll("button")];
const status = byId("setup-status");

async function getProfileStatus() {
  return send({type: "profile-status"});
}

const siteAccess = {origins: ["http://*/*", "https://*/*"]};
const options = [...byId("setup-options").querySelectorAll("input")];
const chosen = () => options.filter(({checked, disabled}) => checked && !disabled).map(({name}) => name);

function showFinish() {
  const count = chosen().length;
  byId("finish").textContent = count ? `Turn on ${count} and finish` : "Finish";
}
byId("setup-options").addEventListener("change", showFinish);

async function send(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (!reply || reply.error) throw new Error(reply?.error || "Couldn’t contact the extension. Reopen setup and try again.");
  return reply;
}

// Protections that are already on can only be turned off in settings.
async function showOptions() {
  const current = await send({type: "protection-status"});
  for (const option of options) {
    const {enabled} = current[option.name];
    option.disabled = enabled || current.locked;
    if (enabled || current.locked) option.checked = enabled;
  }
  if (current.locked) byId("setup-note").textContent = "Your settings are locked with a password. Unlock them in settings to change protections.";
  showFinish();
}

async function run(action) {
  controls.forEach(control => { control.disabled = true; });
  setStatus(status, "Opening setup…", "checking");
  try {
    await action();
    status.textContent = "";
  } catch (error) {
    setStatus(status, error.message, "error");
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
}

async function show(step) {
  if (step === 1 || step === 2) {
    const {configured, activeName} = await getProfileStatus();
    byId("profile-info").textContent = configured
      ? "Connected to " + activeName + ". Find it under DNS filters in settings."
      : "A personal profile is optional. Add one to check sites against your own filtering rules.";
    byId("setup-summary").textContent = configured
      ? "Sites will be checked with the public filters and your personal DNS profile (“" + activeName + "”)."
      : "Sites will be checked with the public filters. You can add a personal DNS profile later under DNS filters.";
  }
  if (step === 2) await showOptions();
  await chrome.storage.local.set({setupStep: step});
  sections.forEach((section, index) => {
    section.hidden = index !== step;
    if (index === step) steps[index].setAttribute("aria-current", "step");
    else steps[index].removeAttribute("aria-current");
  });
  sections[step].querySelector("h2").focus();
}

for (const button of document.querySelectorAll("[data-step]")) {
  button.onclick = () => run(() => show(Number(button.dataset.step)));
}

byId("finish").onclick = () => run(async () => {
  const names = chosen();
  // Ask before any other work, because the browser only accepts a request right after a click.
  if (names.some(name => name !== "commitment") && !await chrome.permissions.request(siteAccess)) {
    throw new Error("Website access was declined. Allow it, or untick every option except Commitment mode.");
  }
  if (names.length) await send({type: "turn-on-protections", names});
  await chrome.storage.local.remove("setupStep");
  location.replace("settings.html");
});

void run(async () => {
  const {setupStep} = await chrome.storage.local.get("setupStep");
  await show([0, 1, 2].includes(setupStep) ? setupStep : 0);
});
