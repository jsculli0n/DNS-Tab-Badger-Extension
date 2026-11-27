import {exceptionHostname, exceptionSettings} from "./exceptions.js";
import {siteHostname} from "./dns.js";
import {extraFilterKey, extraFilters, publicFilters} from "./providers.js";

const element = id => document.getElementById(id);
const status = element("status");
const domainStatus = element("domain-status");
const settingsForm = element("settings");
const endpoint = element("endpoint");
const dialog = element("confirm-change");
const formLabels = {
  "setup-profile": "Connect",
  "verify-profile": "Run profile test",
  "schedule-change": "Continue"
};
let current;
let formAction;
let readyTimer;
let exceptionTimer;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response) throw new Error("The extension did not respond. Reopen this panel and try again.");
  if (response.error) throw new Error(response.error);
  return response;
}

element("installed-version").textContent = "Installed version " + chrome.runtime.getManifest().version;

const navigation = [...document.querySelectorAll("nav [data-view]")];
async function refreshCacheSummary() {
  try {
    const {allowed, blocked, limit} = await send({type: "cache-summary"});
    element("cache-summary").textContent = `${allowed} allowed · ${blocked} blocked · ${limit} sites maximum.`;
  } catch {
    element("cache-summary").textContent = "Couldn’t load saved checks.";
  }
}
function openView(view) {
  if (!navigation.some(button => button.dataset.view === view)) view = "overview";

  for (const button of navigation) {
    const selected = button.dataset.view === view;
    button.tabIndex = selected ? 0 : -1;
    button.setAttribute("aria-selected", String(selected));
    element(button.dataset.view).hidden = !selected;
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  status.textContent = "";
  if (view === "exceptions") void renderExceptions();
  else clearTimeout(exceptionTimer);
}
for (const button of navigation) {
  button.addEventListener("click", () => openView(button.dataset.view));
  button.addEventListener("keydown", event => {
    const index = navigation.indexOf(button);
    const destinations = {ArrowRight: (index + 1) % navigation.length,
      ArrowLeft: (index + navigation.length - 1) % navigation.length,
      ArrowDown: (index + 1) % navigation.length, ArrowUp: (index + navigation.length - 1) % navigation.length,
      Home: 0, End: navigation.length - 1};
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
for (const button of document.querySelectorAll("[data-setting-panel]")) {
  button.addEventListener("click", () => {
    const panel = element(button.dataset.settingPanel);
    panel.open = true;
    panel.querySelector("summary").focus();
  });
}

function formatTime(time) {
  return new Date(time).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
}

function displayControlDCheck(configured, verifiedAt) {
  element("control-d-check").textContent = verifiedAt && configured
    ? "Last successful check " + formatTime(verifiedAt)
    : configured ? "Connection check needed" : "Optional · Not set up";
}

function showForm(action) {
  formAction = action;
  settingsForm.hidden = !action;
  endpoint.disabled = action === "verify-profile";
  endpoint.required = Boolean(action) && !endpoint.disabled;
  element("endpoint-setup").hidden = endpoint.disabled;
  element("close-form").hidden = !current?.configured;
  endpoint.value = "";
  if (!action) return;
  element("profile-name").value = "";
  element("save-profile").textContent = formLabels[action];
}

function render(data) {
  current = data;
  const {configured, verifiedAt, availableAt} = data;
  displayControlDCheck(configured, verifiedAt);
  element("custom-name").textContent = configured ? data.activeName : "Custom Control D";
  element("custom-status").textContent = configured ? "Required" : "Not set up";
  element("profile-status").textContent = verifiedAt
    ? `${data.activeName} · Last connection check ${formatTime(verifiedAt)}.`
    : configured ? "Profile added. Check the connection using example.com." : "No personal resolver connected. The public filters are on.";
  element("profile-actions").hidden = !configured;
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
  const pair = current.activeName + " → " + current.pendingName;
  element("activate").disabled = remaining > 0;
  element("pending-status").textContent = remaining > 0
    ? `${pair} · Available in ${hours}h ${minutes % 60}m (${formatTime(current.availableAt)}).`
    : `${pair} · Ready to switch.`;
  if (remaining > 0) readyTimer = setTimeout(updateCountdown, Math.min(remaining, 60000));
}

async function runProfileAction(message, button) {
  button.disabled = true;
  status.textContent = "Working…";
  try {
    const data = await send(message);
    render(data);
    status.textContent = {
      "setup-profile": "Your profile is active.",
      "verify-profile": "Connection successful.",
      "schedule-change": "24-hour wait started.",
      "activate-change": "Profile switched. If you use Secure DNS in your browser, update its address too.",
      "cancel-change": "Change cancelled."
    }[message.type];
  } catch (error) {
    status.textContent = error.message;
  } finally {
    if (button !== element("change") && !(button === element("activate") && !current?.availableAt)) {
      button.disabled = false;
    }
  }
}

element("verify").addEventListener("click", event => void runProfileAction({type: "verify-profile"}, event.currentTarget));
element("change").addEventListener("click", () => showForm("schedule-change"));
element("close-form").addEventListener("click", () => showForm(null));
for (const [id, type] of [["activate", "activate-change"], ["cancel", "cancel-change"]]) {
  element(id).addEventListener("click", event => { void runProfileAction({type}, event.currentTarget); });
}

settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  const message = {type: formAction, endpoint: endpoint.value, name: element("profile-name").value};
  if (formAction === "schedule-change") {
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => {
      if (dialog.returnValue === "confirm") void runProfileAction(message, element("save-profile"));
    }, {once: true});
    dialog.showModal();
    return;
  }
  if (formAction) void runProfileAction(message, element("save-profile"));
});

element("test").addEventListener("click", async () => {
  try {
    await send({type: "test-notification"});
    status.textContent = "Test notification sent.";
  } catch (error) {
    status.textContent = error.message;
  }
});

element("domain-check").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  domainStatus.textContent = "Checking…";
  try {
    const input = element("domain").value.trim();
    const domain = input.includes("://") ? input : `https://${input}`;
    const hostname = siteHostname(domain);
    if (!hostname) throw new Error("Enter a public website domain.");
    const {result, provider, unavailable = []} = await send({type: "check-domain", domain: "https://" + hostname});
    const allowedBy = provider === "Custom Control D" ? "your Control D profile" : "the reachable filters";
    domainStatus.textContent = {
      blocked: `${hostname} was stopped by ${provider}.`,
      allowed: `${hostname} was allowed by ${allowedBy}.${unavailable.length ? " Could not verify with " + unavailable.join(", ") + "." : ""}`,
      nxdomain: `${hostname} is blocked or does not exist (NXDOMAIN).`,
      refused: `${provider} refused to resolve ${hostname}.`,
      unavailable: `Could not verify ${hostname} with ${provider}.`,
      "no-address": `No IP address for ${hostname}. No block was confirmed.`
    }[result];
  } catch (error) {
    domainStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

send({type: "profile-status"}).then(render, error => {
  element("control-d-check").textContent = "Unavailable";
  status.textContent = error.message;
});

const filterSettings = element("filter-settings");
const filterOptions = element("filter-options");
const saveFilters = element("save-filters");
const filterStatus = element("filter-selection-status");
let currentFilters;
let filtersSaving = false;
let lastHealth;

const filterInputs = publicFilters.map(filter => {
  const row = document.createElement("div");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = "public-filter-" + filter.id;
  input.disabled = Boolean(filter.required);
  const label = document.createElement("label");
  label.htmlFor = input.id;
  label.textContent = filter.name;
  const detail = document.createElement("small");
  row.append(input, label, detail);
  filterOptions.append(row);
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
  filterStatus.textContent = selected.length ? `${requiredFilterCount + selected.length} public filters selected.` : "Choose at least one additional public DNS filter.";
  const replies = {
    allowed: "Allowed on last check", blocked: "Blocked on last check", unavailable: "Unavailable on last check",
    nxdomain: "Domain not found on last check", refused: "Refused on last check", "no-address": "No address on last check"
  };
  for (const {id, name, required, input, detail} of filterInputs) {
    const enabled = required || currentFilters.includes(id);
    const answer = lastHealth?.answers?.[name] ?? (lastHealth?.unavailable?.includes(name) ? "unavailable" : null);
    const status = replies[answer];
    detail.textContent = required ? ["Required", status].filter(Boolean).join(" · ") :
      input.checked !== enabled ? (input.checked ? "Will enable" : "Will turn off") :
      enabled ? (status ?? "On") : "Off";
  }
}

function renderFilterSettings(value) {
  currentFilters = extraFilters(value);
  for (const {id, required, input} of filterInputs) input.checked = required || currentFilters.includes(id);
  filterOptions.disabled = filtersSaving;
  updateFilterForm();
}

filterOptions.addEventListener("change", updateFilterForm);
filterSettings.addEventListener("submit", async event => {
  event.preventDefault();
  if (saveFilters.disabled) return;
  filtersSaving = true;
  filterOptions.disabled = true;
  saveFilters.disabled = true;
  let message;
  try {
    const {selection} = await send({type: "set-dns-filters", selection: selectedFilters()});
    renderFilterSettings(selection);
    message = "DNS filters saved. New visits use the selected filters.";
  } catch (error) {
    message = error.message;
  } finally {
    filtersSaving = false;
    filterOptions.disabled = false;
    updateFilterForm();
    filterStatus.textContent = message;
  }
});

chrome.storage.local.get(extraFilterKey).then(data => renderFilterSettings(data[extraFilterKey]), () => {
  filterStatus.textContent = "Couldn’t load DNS filters. Reopen settings to try again.";
});

function showHealth(health) {
  if (!health) return;
  lastHealth = health;
  updateFilterForm();
  const labels = {ok: "Site allowed", blocked: "Site blocked", refused: "Lookup refused", nxdomain: "Domain not found", exception: "Site exception applied", partial: "Site allowed with fewer filters", unavailable: "Site check unavailable", "check-error": "Extension check failed", setup: "Setup needed", error: "Could not stop a site", ready: "Waiting for your first site check"};
  element("health-card").dataset.state = health.state;
  element("health").textContent = labels[health.state];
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
    displayControlDCheck(Boolean(settings?.endpoint), settings?.verifiedAt);
  }
});

element("clear-allowed").addEventListener("click", async () => {
  try {
    await send({type: "clear-allowed"});
    await refreshCacheSummary();
    status.textContent = "Saved checks cleared.";
  } catch (error) {
    status.textContent = error.message;
  }
});


const exceptionDialog = element("exception-dialog");
const delayButton = element("toggle-exception-delay");
const cancelDisableButton = element("cancel-delay-disable");
let exceptionDraft;


function resetExceptionForm() {
  element("exception-form").reset();
  element("exception-host").readOnly = false;
  element("cancel-edit").hidden = true;
}
element("cancel-edit").onclick = resetExceptionForm;

async function exceptionAction(type, hostname, includeSubdomains = false) {
  try {
    const {availableAt} = await send({type, hostname, includeSubdomains});
    resetExceptionForm();
    status.textContent = {
      "save-exception": availableAt ? `Exception requested. You can apply it after ${formatTime(availableAt)}.` : "Exception active.",
      "remove-exception": "Exception removed.",
      "activate-exception": "Exception applied.",
      "cancel-exception": "Exception request cancelled."
    }[type];
  } catch (error) {
    status.textContent = error.message;
  }
}

async function changeExceptionDelay(action) {
  try {
    await send({type: "set-exception-delay", action});
    status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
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
  for (const [title, action, disabled] of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title;
    button.disabled = Boolean(disabled);
    button.onclick = action;
    row.append(button);
  }
  list.append(row);
}

function editException(hostname, entry) {
  element("exception-host").value = hostname;
  element("exception-host").readOnly = true;
  element("cancel-edit").hidden = false;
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
  element("exception-delay-status").textContent = pending
    ? ready ? "The wait is over. Confirm to turn the delay off."
      : `The delay stays on. You can turn it off after ${formatTime(disableAvailableAt)}.`
    : enabled ? "On" : "Off";
}
cancelDisableButton.onclick = () => void changeExceptionDelay("cancel-disable");

async function renderExceptions() {
  clearTimeout(exceptionTimer);
  let data;
  try {
    data = await exceptionSettings();
  } catch {
    status.textContent = "Couldn’t load site exceptions. Try reopening this section.";
    return;
  }
  if (element("exceptions").hidden) return;
  const {exceptions, pendingExceptions, exceptionDelay} = data;
  const now = Date.now();
  renderExceptionDelay(exceptionDelay, now);
  const list = element("exception-list");
  const pendingList = element("pending-exception-list");
  list.replaceChildren();
  pendingList.replaceChildren();
  const deadline = [exceptionDelay.disableAvailableAt];
  for (const host of Object.keys(exceptions).sort()) {
    const entry = exceptions[host];
    if (!entry.active && pendingExceptions[host]) continue;
    const description = entry.active ? (entry.includeSubdomains ? "Includes subdomains" : "This hostname only") : "Pending confirmation";
    exceptionRow(list, host, description, [
      [entry.active ? "Edit" : "Review", () => editException(host, entry)],
      [entry.active ? "Remove" : "Cancel request", () => exceptionAction("remove-exception", host)]
    ]);
  }
  for (const host of Object.keys(pendingExceptions).sort()) {
    const {availableAt, includeSubdomains} = pendingExceptions[host];
    const ready = Number.isFinite(availableAt) && availableAt <= now;
    const scope = includeSubdomains ? "Includes subdomains" : "This hostname only";
    const timing = ready ? "Ready to apply" : "Available " + formatTime(availableAt);
    exceptionRow(pendingList, host, `${scope} · ${timing}`, [
      ["Apply", () => exceptionAction("activate-exception", host), !ready],
      ["Cancel", () => exceptionAction("cancel-exception", host)]
    ]);
    deadline.push(availableAt);
  }
  element("pending-exceptions").hidden = !pendingList.childElementCount;
  if (!list.childElementCount) list.textContent = "No site exceptions.";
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
    void exceptionAction("save-exception", draft.hostname, draft.includeSubdomains);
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
    status.textContent = error.message;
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
  element("first-visit-state").textContent = enabled ? "On" : websiteAccess ? "Off · Website access granted" : "Off";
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
  let reloading = false;
  try {
    if (enabled && !await chrome.permissions.request({origins:["http://*/*","https://*/*"]})) {
      throw Error("Website access was declined. First-visit protection is off.");
    }
    const state = await send({type:"set-first-visit", enabled});
    displayGate(state);
    reloading = state.reloading === true;
    element("gate-status").textContent = reloading ? "First-visit protection is off. Refreshing DNS access…" :
      enabled ? "First-visit protection is on." : "First-visit protection is off.";
    if (reloading) setTimeout(() => location.reload(), 750);
  } catch (error) {
    const state = await send({type:"first-visit-status"}).catch(() => null);
    if (state) displayGate(state);
    element("gate-status").textContent = error.message;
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
    element("first-visit-state").textContent = "Unavailable";
    element("gate-status").textContent = error.message;
  }
}
chrome.permissions.onAdded.addListener(() => void refreshGate());
chrome.permissions.onRemoved.addListener(() => void refreshGate());
window.addEventListener("focus", () => {
  void refreshGate();
  if (!element("exceptions").hidden) void renderExceptions();
});
void refreshGate();
