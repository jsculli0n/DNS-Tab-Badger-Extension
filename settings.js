import {exceptionHostname, exceptionSettings} from "./exceptions.js";
import {siteHostname} from "./dns.js";
import {extraFilterKey, extraFilters, isPersonalProviderLabel, personalProviders, publicFilters} from "./providers.js";
import {answerLabel, renderAnswers, setStatus} from "./result-view.js";

const element = id => document.getElementById(id);
const domainResult = element("domain-result");
const domainStatus = element("domain-status");
const domainDetail = element("domain-detail");
const domainAnswers = element("domain-answers");
const settingsForm = element("settings");
const endpoint = element("endpoint");
const providerSelect = element("personal-provider");
for (const [id, provider] of Object.entries(personalProviders)) {
  providerSelect.add(new Option(provider.name, id));
}

function showProviderHelp() {
  const {placeholder, hint, guide} = personalProviders[providerSelect.value];
  endpoint.placeholder = placeholder;
  element("provider-hint").textContent = hint;
  element("provider-guide").href = guide;
}
providerSelect.addEventListener("change", showProviderHelp);
const profileFeedback = element("profile-feedback");
const profileButtons = ["verify", "change", "activate", "cancel", "save-profile", "close-form"].map(element);
const dialog = element("confirm-change");
const formLabels = {
  "setup-profile": "Connect",
  "schedule-change": "Continue"
};
let current;
let formAction;
let profileBusy = false;
let readyTimer;
let exceptionTimer;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response) throw new Error("The extension did not respond. Reopen this panel and try again.");
  if (response.error) throw new Error(response.error);
  return response;
}

element("installed-version").textContent = "Installed version " + chrome.runtime.getManifest().version;

const tablist = document.querySelector(".settings-tabs");
const navigation = [...tablist.querySelectorAll("[data-view]")];
const sidebar = matchMedia("(min-width: 820px)");
function updateTabOrientation() {
  tablist.setAttribute("aria-orientation", sidebar.matches ? "vertical" : "horizontal");
}
sidebar.addEventListener("change", updateTabOrientation);
updateTabOrientation();

async function refreshCacheSummary() {
  try {
    const {allowed, blocked, limit} = await send({type: "cache-summary"});
    element("cache-summary").textContent = `${allowed} allowed · ${blocked} blocked · ${limit} sites maximum.`;
  } catch {
    element("cache-summary").textContent = "Couldn’t load saved checks.";
  }
}
function openView(view) {
  const active = navigation.find(button => button.dataset.view === view) ?? navigation[0];
  const changed = active.getAttribute("aria-selected") !== "true";
  for (const button of navigation) {
    const selected = button === active;
    button.tabIndex = selected ? 0 : -1;
    button.setAttribute("aria-selected", String(selected));
    element(button.dataset.view).hidden = !selected;
  }
  if (changed) window.scrollTo(0, 0);
  if (active.dataset.view === "exceptions") void renderExceptions();
  else clearTimeout(exceptionTimer);
}
for (const button of navigation) {
  button.addEventListener("click", () => openView(button.dataset.view));
  button.addEventListener("keydown", event => {
    const index = navigation.indexOf(button);
    const [previous, following] = sidebar.matches ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    const destinations = {
      [previous]: (index + navigation.length - 1) % navigation.length,
      [following]: (index + 1) % navigation.length,
      Home: 0,
      End: navigation.length - 1
    };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    const next = navigation[destinations[event.key]];
    openView(next.dataset.view);
    next.focus();
  });
}
element("cache-details").addEventListener("toggle", event => {
  if (event.currentTarget.open) void refreshCacheSummary();
});

function formatTime(time) {
  return new Date(time).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
}

function displayProfileCheck(configured, verifiedAt) {
  const text = configured ? verifiedAt ? "Connected" : "Check needed" : "Optional";
  const state = configured ? verifiedAt ? "on" : "waiting" : "ready";
  setStatus(element("personal-dns-check"), text, state);
}

function showForm(action) {
  formAction = action;
  settingsForm.hidden = !action;
  element("profile-actions").hidden = !current?.configured || Boolean(action);
  element("close-form").hidden = !current?.configured;
  endpoint.value = "";
  if (!action) return;
  providerSelect.value = current?.activeProvider ?? "controld";
  showProviderHelp();
  element("profile-name").value = "";
  element("save-profile").textContent = formLabels[action];
}

function render(data) {
  current = data;
  const {configured, verifiedAt, availableAt} = data;
  displayProfileCheck(configured, verifiedAt);
  const providerName = personalProviders[data.activeProvider]?.name ?? "Personal DNS";
  element("custom-name").textContent = configured ? `${providerName} · ${data.activeName}` : "Personal DNS";
  setStatus(element("custom-status"), configured ? "Required" : "Not set up", configured ? "on" : "ready");
  element("profile-status").textContent = verifiedAt
    ? `${providerName} · ${data.activeName} · Last connection check ${formatTime(verifiedAt)}.`
    : configured ? "Profile added. Check the connection using example.com." : "No personal resolver connected. The public filters are on.";
  element("change").disabled = Boolean(availableAt);
  element("pending").hidden = !availableAt;
  updateCountdown();
  showForm(configured ? null : "setup-profile");
}

function updateCountdown() {
  clearTimeout(readyTimer);
  if (!current?.availableAt) return;
  const remaining = current.availableAt - Date.now();
  const minutes = Math.max(0, Math.ceil(remaining / 60000));
  const hours = Math.floor(minutes / 60);
  const pendingProvider = personalProviders[current.pendingProvider]?.name ?? "Personal DNS";
  const pair = `${current.activeName} → ${pendingProvider} · ${current.pendingName}`;
  element("activate").disabled = remaining > 0 || profileBusy;
  element("pending-status").textContent = remaining > 0
    ? `${pair} · Available in ${hours}h ${minutes % 60}m (${formatTime(current.availableAt)}).`
    : `${pair} · Ready to switch.`;
  if (remaining > 0) readyTimer = setTimeout(updateCountdown, Math.min(remaining, 60000));
}

async function runProfileAction(message) {
  if (profileBusy) return;
  profileBusy = true;
  for (const button of profileButtons) button.disabled = true;
  setStatus(profileFeedback, message.type === "verify-profile" ? "Checking connection…" : "Working…", "checking");
  try {
    const data = await send(message);
    render(data);
    setStatus(profileFeedback, {
      "setup-profile": "Your profile is active.",
      "verify-profile": "Connection successful.",
      "schedule-change": "24-hour wait started.",
      "activate-change": "Profile switched. If you use Secure DNS in your browser, update its address too.",
      "cancel-change": "Change cancelled."
    }[message.type], "ok");
  } catch (error) {
    setStatus(profileFeedback, error.message, "error");
  } finally {
    profileBusy = false;
    for (const button of profileButtons) button.disabled = false;
    element("change").disabled = Boolean(current?.availableAt);
    updateCountdown();
  }
}

element("verify").addEventListener("click", () => void runProfileAction({type: "verify-profile"}));
element("change").addEventListener("click", () => {
  profileFeedback.textContent = "";
  showForm("schedule-change");
  element("profile-name").focus();
});
element("close-form").addEventListener("click", () => {
  showForm(null);
  element("change").focus();
});
for (const [id, type] of [["activate", "activate-change"], ["cancel", "cancel-change"]]) {
  element(id).addEventListener("click", () => void runProfileAction({type}));
}

settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  if (profileBusy || !formAction) return;
  const message = {type: formAction, endpoint: endpoint.value, provider: providerSelect.value, name: element("profile-name").value};
  if (formAction === "schedule-change") {
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => {
      if (dialog.returnValue === "confirm") void runProfileAction(message);
    }, {once: true});
    dialog.showModal();
    return;
  }
  void runProfileAction(message);
});

function showPrivateAccess(allowed) {
  setStatus(element("private-window-state"), allowed ? "On" : "Not filtered", allowed ? "on" : "waiting");
}
chrome.extension.isAllowedIncognitoAccess().then(showPrivateAccess, () => {
  setStatus(element("private-window-state"), "Unavailable", "unavailable");
});
element("open-extension-details").addEventListener("click", async () => {
  try {
    await chrome.tabs.create({url: "chrome://extensions/?id=" + chrome.runtime.id});
  } catch {
    setStatus(element("private-window-feedback"), "Open your browser’s extensions page and choose Details for DNS Tab Badger.", "error");
  }
});

element("test").addEventListener("click", async event => {
  const button = event.currentTarget;
  const feedback = element("notification-feedback");
  button.disabled = true;
  try {
    await send({type: "test-notification"});
    setStatus(feedback, "Test notification sent.", "ok");
  } catch (error) {
    setStatus(feedback, error.message, "error");
  } finally {
    button.disabled = false;
  }
});

function showDomainResult(state, title, detail, answers) {
  domainResult.hidden = false;
  domainResult.dataset.state = state;
  domainStatus.textContent = title;
  domainDetail.textContent = detail;
  renderAnswers(domainAnswers, answers);
}

const domainForm = element("domain-check");
const checkButton = domainForm.querySelector("button");
domainForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (checkButton.disabled) return;
  checkButton.disabled = true;
  try {
    const input = element("domain").value.trim();
    const domain = input.includes("://") ? input : `https://${input}`;
    const hostname = siteHostname(domain);
    if (!hostname) throw new Error("Enter a public website domain.");
    showDomainResult("checking", "Checking " + hostname, "Waiting for DNS replies…");
    const {result, provider, unavailable = [], answers} = await send({type: "check-domain", domain: "https://" + hostname});
    const allowedBy = isPersonalProviderLabel(provider) ? "your " + provider.slice("Custom ".length) + " profile" : "the reachable filters";
    const incomplete = unavailable.length > 0 || Object.values(answers || {}).includes("no-address");
    const state = result === "allowed" && incomplete ? "partial" : result;
    const messages = {
      blocked: ["Site blocked", `${provider} blocked ${hostname}.`],
      allowed: ["Site allowed", `${hostname} was allowed by ${allowedBy}.`],
      partial: ["Site allowed with fewer filters", `${hostname} was allowed by ${allowedBy}. Some filters couldn’t verify it.`],
      nxdomain: ["Domain not found", `${provider} could not find ${hostname}. No content block was confirmed.`],
      refused: ["Lookup refused", `${provider} declined the lookup for ${hostname}.`],
      unavailable: ["Site could not be verified", isPersonalProviderLabel(provider)
        ? `Your required personal DNS profile couldn’t verify ${hostname}.`
        : `The enabled providers couldn’t verify ${hostname}.`],
      "no-address": ["No address found", `There was no IP address for ${hostname}.`]
    };
    const [title, detail] = messages[state] || ["Site check unavailable", "Try the lookup again."];
    showDomainResult(state, title, detail, answers);
  } catch (error) {
    showDomainResult("check-error", "Couldn’t check the site", error.message);
  } finally {
    checkButton.disabled = false;
  }
});

send({type: "profile-status"}).then(render, error => {
  setStatus(element("personal-dns-check"), "Unavailable", "unavailable");
  setStatus(element("profile-status"), error.message, "error");
});

const filterSettings = element("filter-settings");
const filterOptions = element("filter-options");
const saveFilters = element("save-filters");
const filterStatus = element("filter-selection-status");
const filterFeedback = element("filter-feedback");
let currentFilters;
let filtersSaving = false;
let lastHealth;

const filterInputs = publicFilters.map(filter => {
  const row = document.createElement("label");
  row.className = "provider-option";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = "public-filter-" + filter.id;
  input.disabled = Boolean(filter.required);
  const label = document.createElement("span");
  label.id = input.id + "-label";
  label.textContent = filter.name;
  const detail = document.createElement("small");
  detail.id = input.id + "-status";
  input.setAttribute("aria-labelledby", label.id);
  input.setAttribute("aria-describedby", detail.id);
  row.append(input, label, detail);
  element(filter.required ? "required-filters" : "additional-filters").append(row);
  return {...filter, input, detail};
});
const requiredFilterCount = filterInputs.filter(({required}) => required).length;

function selectedFilters() {
  return filterInputs.filter(({required, input}) => !required && input.checked).map(({id}) => id);
}

function updateFilterForm() {
  if (!currentFilters) return;
  const selected = selectedFilters();
  saveFilters.disabled = filtersSaving || selected.length === 0 || selected.join() === currentFilters.join();
  setStatus(filterStatus, selected.length ? `${requiredFilterCount + selected.length} public filters selected.`
    : "Choose at least one additional public DNS filter.", selected.length ? "ready" : "waiting");
  for (const {id, name, required, input, detail} of filterInputs) {
    const enabled = required || currentFilters.includes(id);
    const answer = lastHealth?.answers?.[name] ?? (lastHealth?.unavailable?.includes(name) ? "unavailable" : undefined);
    const reply = answer && answer !== "pending" ? answerLabel(answer) + " on last check" : "";
    if (input.checked !== enabled) setStatus(detail, input.checked ? "Will turn on" : "Will turn off", "waiting");
    else if (enabled) setStatus(detail, reply || (required ? "Required" : "On"), reply ? answer : "ready");
    else setStatus(detail, "Off");
  }
}

function renderFilterSettings(value) {
  currentFilters = extraFilters(value);
  for (const {id, required, input} of filterInputs) input.checked = required || currentFilters.includes(id);
  filterOptions.disabled = filtersSaving;
  updateFilterForm();
}

filterOptions.addEventListener("change", () => {
  filterFeedback.textContent = "";
  updateFilterForm();
});
filterSettings.addEventListener("submit", async event => {
  event.preventDefault();
  if (saveFilters.disabled) return;
  filtersSaving = true;
  filterOptions.disabled = true;
  saveFilters.disabled = true;
  setStatus(filterFeedback, "Saving filters…", "checking");
  try {
    const {selection} = await send({type: "set-dns-filters", selection: selectedFilters()});
    renderFilterSettings(selection);
    setStatus(filterFeedback, "DNS filters saved. New visits use the selected filters.", "ok");
  } catch (error) {
    setStatus(filterFeedback, error.message, "error");
  } finally {
    filtersSaving = false;
    filterOptions.disabled = false;
    updateFilterForm();
  }
});

chrome.storage.local.get(extraFilterKey).then(data => renderFilterSettings(data[extraFilterKey]), () => {
  setStatus(filterFeedback, "Couldn’t load DNS filters. Reopen settings to try again.", "error");
  filterStatus.textContent = "";
});

function showHealth(health) {
  if (!health) return;
  lastHealth = health;
  updateFilterForm();
  const labels = {ok: "Site allowed", blocked: "Site blocked", refused: "Lookup refused", nxdomain: "Domain not found", exception: "Site exception applied", partial: "Site allowed with fewer filters", unavailable: "Site check unavailable", "check-error": "Extension check failed", setup: "Setup needed", error: "Could not stop a site", ready: "Waiting for your first site check"};
  element("health-card").dataset.state = health.state;
  element("health").textContent = labels[health.state] || "Site check status unavailable";
  const detail = health.state === "exception" ? "Checks skipped" : health.allCached ? "Saved decision" : "Fresh check";
  element("health-time").textContent = health.state === "ready" ? "Open a website to see a result." :
    [detail, health.provider, formatTime(health.time)].filter(Boolean).join(" · ");
}
chrome.storage.session.get("health").then(({health}) => showHealth(health));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.health) showHealth(changes.health.newValue);
  if (area === "local" && changes[extraFilterKey]) renderFilterSettings(changes[extraFilterKey].newValue);
  if (area === "local" && changes.settings) {
    const settings = changes.settings.newValue;
    displayProfileCheck(Boolean(settings?.endpoint), settings?.verifiedAt);
  }
});

element("clear-allowed").addEventListener("click", async event => {
  const button = event.currentTarget;
  const feedback = element("cache-feedback");
  button.disabled = true;
  try {
    await send({type: "clear-allowed"});
    await refreshCacheSummary();
    setStatus(feedback, "Saved checks cleared.", "ok");
  } catch (error) {
    setStatus(feedback, error.message, "error");
  } finally {
    button.disabled = false;
  }
});


const exceptionDialog = element("exception-dialog");
const delayButton = element("toggle-exception-delay");
const cancelDisableButton = element("cancel-delay-disable");
const exceptionFeedback = element("exception-feedback");
const savedExceptionFeedback = element("saved-exception-feedback");
const pendingExceptionFeedback = element("pending-exception-feedback");
let exceptionDraft;
let exceptionsRevision = 0;

function resetExceptionForm() {
  element("exception-form").reset();
  element("exception-host").readOnly = false;
  element("cancel-edit").hidden = true;
  element("exception-heading").textContent = "Add an exception";
  element("review-exception").textContent = "Review exception";
}
element("cancel-edit").onclick = () => {
  resetExceptionForm();
  exceptionFeedback.textContent = "";
  element("exception-host").focus();
};

async function exceptionAction(type, hostname, {includeSubdomains = false, feedback = exceptionFeedback} = {}) {
  setStatus(feedback, "Saving change…", "checking");
  try {
    const {availableAt} = await send({type, hostname, includeSubdomains});
    const input = element("exception-host");
    if (type === "save-exception" || (input.readOnly && input.value === hostname)) resetExceptionForm();
    setStatus(feedback, {
      "save-exception": availableAt ? `Exception requested. You can apply it after ${formatTime(availableAt)}.` : "Exception active.",
      "remove-exception": "Exception removed.",
      "activate-exception": "Exception applied.",
      "cancel-exception": "Exception request cancelled."
    }[type], "ok");
  } catch (error) {
    setStatus(feedback, error.message, "error");
  }
}

async function changeExceptionDelay(action) {
  const feedback = element("exception-delay-feedback");
  setStatus(feedback, "Saving change…", "checking");
  try {
    await send({type: "set-exception-delay", action});
    feedback.textContent = "";
  } catch (error) {
    setStatus(feedback, error.message, "error");
  }
}

function exceptionRow(list, hostname, description, actions) {
  const row = document.createElement("div");
  const label = document.createElement("p");
  const name = document.createElement("strong");
  const details = document.createElement("small");
  name.textContent = hostname;
  details.textContent = description;
  label.append(name, details);
  row.append(label);
  const buttons = document.createElement("div");
  buttons.className = "actions";
  for (const [title, action, disabled] of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title;
    button.setAttribute("aria-label", title + " " + hostname);
    button.disabled = Boolean(disabled);
    button.onclick = action;
    buttons.append(button);
  }
  row.append(buttons);
  list.append(row);
}

function editException(hostname, entry) {
  element("exception-host").value = hostname;
  element("exception-host").readOnly = true;
  element("cancel-edit").hidden = false;
  element("exception-heading").textContent = "Edit exception";
  element("review-exception").textContent = "Review change";
  exceptionFeedback.textContent = "";
  element("exception-scope").value = entry.includeSubdomains ? "subdomains" : "exact";
  element("exception-scope").focus();
  if (!entry.active) element("exception-form").requestSubmit();
}

function renderExceptionDelay({enabled, disableAvailableAt}, now) {
  const pending = Number.isFinite(disableAvailableAt);
  const ready = pending && now >= disableAvailableAt;
  const action = !enabled ? "enable" : ready ? "confirm-disable" : "request-disable";
  delayButton.textContent = !enabled ? "Turn on delay" : ready ? "Confirm turning off delay" : "Request to turn off delay";
  delayButton.disabled = pending && !ready;
  delayButton.onclick = () => void changeExceptionDelay(action);
  cancelDisableButton.hidden = !pending;
  setStatus(element("exception-delay-status"), enabled ? "On" : "Off", pending ? "waiting" : enabled ? "on" : "ready");
  const detail = pending ? ready ? "The wait is over. Confirm to turn the delay off."
    : `You can turn the delay off after ${formatTime(disableAvailableAt)}.` : "";
  setStatus(element("exception-delay-detail"), detail, "waiting");
}
cancelDisableButton.onclick = () => void changeExceptionDelay("cancel-disable");

async function renderExceptions() {
  const revision = ++exceptionsRevision;
  clearTimeout(exceptionTimer);
  let data;
  try {
    data = await exceptionSettings();
  } catch {
    if (revision === exceptionsRevision) setStatus(exceptionFeedback, "Couldn’t load site exceptions. Try reopening this section.", "error");
    return;
  }
  if (revision !== exceptionsRevision || element("exceptions").hidden) return;
  const {exceptions, pendingExceptions, exceptionDelay} = data;
  const now = Date.now();
  renderExceptionDelay(exceptionDelay, now);
  const list = element("exception-list");
  const pendingList = element("pending-exception-list");
  const focused = document.activeElement;
  const focusedList = focused?.closest(".exception-list");
  const focusLabel = focusedList && focused.getAttribute("aria-label");
  list.replaceChildren();
  pendingList.replaceChildren();
  const deadline = [exceptionDelay.disableAvailableAt];
  for (const host of Object.keys(exceptions).sort()) {
    const entry = exceptions[host];
    if (!entry.active && pendingExceptions[host]) continue;
    const description = entry.active ? (entry.includeSubdomains ? "Includes subdomains" : "This hostname only") : "Pending confirmation";
    exceptionRow(list, host, description, [
      [entry.active ? "Edit" : "Review", () => editException(host, entry)],
      [entry.active ? "Remove" : "Cancel request", () => exceptionAction("remove-exception", host, {feedback: savedExceptionFeedback})]
    ]);
  }
  for (const host of Object.keys(pendingExceptions).sort()) {
    const {availableAt, includeSubdomains} = pendingExceptions[host];
    const ready = Number.isFinite(availableAt) && availableAt <= now;
    const scope = includeSubdomains ? "Includes subdomains" : "This hostname only";
    const timing = ready ? "Ready to apply" : "Available " + formatTime(availableAt);
    exceptionRow(pendingList, host, `${scope} · ${timing}`, [
      ["Apply", () => exceptionAction("activate-exception", host, {feedback: savedExceptionFeedback}), !ready],
      ["Cancel", () => exceptionAction("cancel-exception", host, {feedback: pendingExceptionFeedback})]
    ]);
    deadline.push(availableAt);
  }
  element("pending-exceptions").hidden = !pendingList.childElementCount;
  element("empty-exceptions").hidden = Boolean(list.childElementCount);
  if (focusLabel) {
    const replacement = [...focusedList.querySelectorAll("button:enabled")].find(button => button.getAttribute("aria-label") === focusLabel);
    (replacement ?? element(focusedList === pendingList && pendingList.childElementCount
      ? "pending-exceptions-heading" : "saved-exceptions-heading")).focus({preventScroll: Boolean(replacement)});
  }
  const next = Math.min(...deadline.filter(time => time > now));
  if (Number.isFinite(next)) exceptionTimer = setTimeout(renderExceptions, Math.max(0, next - Date.now()));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.exceptions || changes.pendingExceptions || changes.exceptionDelay) &&
      !element("exceptions").hidden) void renderExceptions();
});
exceptionDialog.addEventListener("submit", event => {
  const draft = exceptionDraft;
  exceptionDraft = undefined;
  if (draft && event.submitter?.value === "confirm") {
    void exceptionAction("save-exception", draft.hostname, {includeSubdomains: draft.includeSubdomains});
  }
});
exceptionDialog.addEventListener("cancel", () => { exceptionDraft = undefined; });
element("exception-form").addEventListener("submit", event => {
  event.preventDefault();
  try {
    const host = exceptionHostname(element("exception-host").value);
    const includeSubdomains = element("exception-scope").value === "subdomains";
    const scope = includeSubdomains ? host + " and every subdomain below it" : host + " only";
    element("exception-prompt").textContent = `This exception covers ${scope}. If the delay is on, new or wider exceptions take 24 hours before you can apply them.`;
    exceptionDraft = {hostname: host, includeSubdomains};
    exceptionDialog.showModal();
  } catch (error) {
    setStatus(exceptionFeedback, error.message, "error");
  }
});

function showSetupLink(step) {
  element("setup-link").textContent = Number.isInteger(step) ? "Resume setup" : "Setup guide";
}
chrome.storage.local.get("setupStep").then(({setupStep}) => showSetupLink(setupStep));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.setupStep) showSetupLink(changes.setupStep.newValue);
});

openView("overview");

const gateButton = element("toggle-gate");
const releaseButton = element("release-web-access");
let firstVisitEnabled = false;
let changingGate = false;
let gateStatusRevision = 0;
function displayGate({enabled, websiteAccess}) {
  firstVisitEnabled = enabled;
  setStatus(element("first-visit-state"), enabled ? "On" : websiteAccess ? "Off · Access granted" : "Off",
    enabled ? "on" : websiteAccess ? "waiting" : "ready");
  gateButton.textContent = enabled ? "Turn off first-visit protection" : "Turn on first-visit protection";
  releaseButton.hidden = enabled || !websiteAccess;
  gateButton.disabled = changingGate;
}
async function changeGate(enabled) {
  if (changingGate) return;
  changingGate = true;
  gateStatusRevision++;
  gateButton.disabled = true;
  releaseButton.disabled = true;
  const feedback = element("gate-status");
  setStatus(feedback, enabled ? "Requesting website access…" : "Turning off First-visit protection…", "checking");
  let reloading = false;
  try {
    if (enabled && !await chrome.permissions.request({origins:["http://*/*","https://*/*"]})) {
      throw Error("Website access was declined. First-visit protection is off.");
    }
    const state = await send({type:"set-first-visit", enabled});
    displayGate(state);
    reloading = state.reloading === true;
    setStatus(feedback, reloading ? "First-visit protection is off. Refreshing DNS access…" :
      enabled ? "First-visit protection is on." : "First-visit protection is off.", reloading ? "checking" : "ok");
    if (reloading) setTimeout(() => location.reload(), 750);
  } catch (error) {
    const state = await send({type:"first-visit-status"}).catch(() => null);
    if (state) displayGate(state);
    setStatus(feedback, error.message, "error");
  } finally {
    if (!reloading) {
      changingGate = false;
      gateButton.disabled = false;
      releaseButton.disabled = false;
    }
  }
}
gateButton.onclick = () => void changeGate(!firstVisitEnabled);
releaseButton.onclick = () => void changeGate(false);

async function refreshGate() {
  if (changingGate) return;
  const revision = ++gateStatusRevision;
  try {
    const state = await send({type:"first-visit-status"});
    if (revision === gateStatusRevision) displayGate(state);
  } catch (error) {
    if (revision !== gateStatusRevision) return;
    setStatus(element("first-visit-state"), "Unavailable", "unavailable");
    setStatus(element("gate-status"), error.message, "error");
  }
}
chrome.permissions.onAdded.addListener(() => void refreshGate());
chrome.permissions.onRemoved.addListener(() => void refreshGate());
window.addEventListener("focus", () => {
  void refreshGate();
  if (!element("exceptions").hidden) void renderExceptions();
});
void refreshGate();
