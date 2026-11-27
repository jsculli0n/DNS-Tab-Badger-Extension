import {exceptionHostname} from "./exceptions.js";
import {siteHostname} from "./dns.js";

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
  if (view === "exceptions") void renderExceptions();

  for (const button of navigation) {
    const selected = button.dataset.view === view;
    button.tabIndex = selected ? 0 : -1;
    button.setAttribute("aria-selected", String(selected));
    element(button.dataset.view).hidden = !selected;
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  status.textContent = "";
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

function formatTime(time) {
  return new Date(time).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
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

send({type: "profile-status"}).then(render, error => { status.textContent = error.message; });

function showHealth(health) {
  if (!health) return;
  const labels = {ok: "Site allowed", blocked: "Site blocked", refused: "Lookup refused", nxdomain: "Domain not found", exception: "Site exception applied", partial: "Site allowed with fewer filters", unavailable: "Site check unavailable", setup: "Setup needed", error: "Could not stop a site", ready: "Waiting for your first site check"};
  const providers = {
    "public-controld": "Control D Family Friendly",
    "public-cloudflare": "Cloudflare Families",
    "public-adguard": "AdGuard Family",
    "public-clean": "CleanBrowsing Family"
  };
  for (const [id, provider] of Object.entries(providers)) {
    const answer = health.answers?.[provider];
    element(id).textContent = answer === "unavailable" || (!answer && health.unavailable?.includes(provider))
      ? "Unavailable on last check"
      : answer === "no-address" ? "No address returned" : "Public filter";
  }
  element("health-card").dataset.state = health.state;
  element("health").textContent = labels[health.state];
  const detail = health.state === "exception" ? "Checks skipped" : health.allCached ? "Saved decision" : "Fresh check";
  element("health-time").textContent = health.state === "ready" ? "Open a website to see a result." :
    [detail, health.provider, formatTime(health.time)].filter(Boolean).join(" · ");
}
chrome.storage.session.get("health").then(({health}) => showHealth(health));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.health) showHealth(changes.health.newValue);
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


function resetExceptionForm() {
  element("exception-form").reset();
  element("exception-host").readOnly = false;
  element("cancel-edit").hidden = true;
}
element("cancel-edit").onclick = resetExceptionForm;

async function exceptionAction(type, hostname, includeSubdomains = false) {
  try {
    await send({type, hostname, includeSubdomains});
    resetExceptionForm();
    status.textContent = {
      "save-exception": "Exception active.",
      "remove-exception": "Exception removed."
    }[type];
  } catch (error) {
    status.textContent = error.message;
  }
}

async function renderExceptions() {

  const {exceptions = {}} = await chrome.storage.local.get("exceptions");
  const list = element("exception-list");
  list.replaceChildren();
  for (const [host, entry] of Object.entries(exceptions).sort(([a], [b]) => a.localeCompare(b))) {
    const row = document.createElement("div");
    const label = document.createElement("p");
    const name = document.createElement("strong");
    name.textContent = host;
    const scope = document.createElement("small");
    scope.textContent = entry.active
      ? entry.includeSubdomains ? "Includes subdomains" : "This hostname only"
      : "Pending confirmation";
    label.append(name, scope);
    row.append(label);
    const addButton = (label, action) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = action;
      row.append(button);
    };
    addButton(entry.active ? "Edit" : "Activate", () => {
      element("exception-host").value = host;
      element("exception-host").readOnly = true;
      element("cancel-edit").hidden = false;
      element("exception-scope").value = entry.includeSubdomains ? "subdomains" : "exact";
      element("exception-scope").focus();
      if (!entry.active) element("exception-form").requestSubmit();
    });
    addButton(entry.active ? "Remove" : "Cancel request", () => exceptionAction("remove-exception", host));
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = "No site exceptions.";
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.exceptions && !element("exceptions").hidden) void renderExceptions();
});
element("exception-form").addEventListener("submit", event => {
  event.preventDefault();
  try {
    const host = exceptionHostname(element("exception-host").value);
    const includeSubdomains = element("exception-scope").value === "subdomains";
    const scope = includeSubdomains ? host + " and every subdomain below it" : host + " only";
    element("exception-prompt").textContent = "The extension will skip checks for " + scope + " immediately.";
    exceptionDialog.returnValue = "cancel";
    exceptionDialog.addEventListener("close", () => {
      if (exceptionDialog.returnValue === "confirm") void exceptionAction("save-exception", host, includeSubdomains);
    }, {once: true});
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
let firstVisitEnabled = false;
function displayGate(enabled) {
  firstVisitEnabled = enabled;
  gateButton.textContent = enabled ? "Turn off first-visit protection" : "Turn on first-visit protection";
  gateButton.disabled = false;
}
gateButton.onclick = async () => {
  const enabled = !firstVisitEnabled;
  gateButton.disabled = true;
  try {
    if (enabled && !await chrome.permissions.request({origins:["http://*/*","https://*/*"]})) {
      throw Error("Website access was declined. First-visit protection is off.");
    }
    displayGate((await send({type:"set-first-visit", enabled})).enabled);
    element("gate-status").textContent = enabled ? "First-visit protection is on." : "First-visit protection is off.";
  } catch (error) {
    element("gate-status").textContent = error.message;
    gateButton.disabled = false;
  }
};
send({type:"first-visit-status"}).then(reply => displayGate(reply.enabled),
  error => { element("gate-status").textContent = error.message; });
