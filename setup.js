import {setStatus} from "./result-view.js";

const byId = id => document.getElementById(id);
const sections = [...document.querySelectorAll("main section")];
const steps = [...byId("progress").children];
const controls = [...document.querySelectorAll("button")];
const status = byId("setup-status");

async function getProfileStatus() {
  const reply = await chrome.runtime.sendMessage({type: "profile-status"});
  if (!reply || reply.error) throw new Error(reply?.error || "Couldn’t contact the extension. Reopen setup and try again.");
  return reply;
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
      ? "Connected to " + activeName + ". Find it under Protection → Personal DNS profile."
      : "A personal profile is optional. Add one to check sites against your own filtering rules.";
    byId("setup-summary").textContent = configured
      ? "Sites will be checked with the public filters and your personal DNS profile (“" + activeName + "”)."
      : "Sites will be checked with the public filters. You can add a personal DNS profile later under Protection.";

  }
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
  await chrome.storage.local.remove("setupStep");
  location.replace("settings.html");
});

void run(async () => {
  const {setupStep} = await chrome.storage.local.get("setupStep");
  await show([0, 1, 2].includes(setupStep) ? setupStep : 0);
});
