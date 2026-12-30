import {addFilterOptions, selectedIds, selectionText} from "./filter-options.js";
import {minimumFilters} from "./providers.js";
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

const filterOptions = addFilterOptions(byId("public-filters"));
let savedSelection = "";
let filtersLocked = false;
let unansweredSelection;

function showFilterChoice() {
  const {length} = selectedIds(filterOptions);
  const tooFew = length < minimumFilters;
  byId("save-filters").disabled = tooFew;
  setStatus(byId("filter-count"), selectionText(length), tooFew ? "waiting" : "ready");
}
byId("setup-filters").addEventListener("change", () => {
  status.textContent = "";
  showFilterChoice();
});

async function showFilters() {
  const {selection, locked, delayed} = await send({type: "filter-status"});
  savedSelection = selection.join();
  filtersLocked = locked;
  for (const {id, input} of filterOptions) input.checked = selection.includes(id);
  byId("setup-filters").disabled = locked;
  if (locked) byId("filter-note").textContent = "Your settings are locked with a password. Unlock them in settings to change filters.";
  else if (delayed) byId("filter-note").textContent = "Commitment mode is on. Added filters start now. Turning one off takes 24 hours, then you confirm it under DNS filters in settings.";
}

byId("save-filters").onclick = () => run(async () => {
  const selection = selectedIds(filterOptions);
  const key = selection.join();
  if (!filtersLocked) {
    if (key !== savedSelection) await send({type: "set-dns-filters", selection});
    savedSelection = key;
    // Say so once if nothing answers, then let the person go on to add a personal profile.
    if (key !== unansweredSelection && !(await send({type: "test-filters"})).answered) {
      unansweredSelection = key;
      throw new Error("None of these filters answered, so sites would be paused. Your network may block them. Choose others, or select Continue again to go on.");
    }
  }
  await show(1);
}, "Checking that your filters answer…");

async function run(action, progress = "Opening setup…") {
  controls.forEach(control => { control.disabled = true; });
  setStatus(status, progress, "checking");
  try {
    await action();
    status.textContent = "";
  } catch (error) {
    setStatus(status, error.message, "error");
  } finally {
    controls.forEach(control => { control.disabled = false; });
    showFilterChoice();
  }
}

async function show(step) {
  if (step === 0) await showFilters();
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
