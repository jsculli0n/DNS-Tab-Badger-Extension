import {ask, askAgain} from "./confirm.js";
import {blockPageSettings, previewKey, readBlockPage} from "./block-page.js";
import {blockHostname} from "./block-list.js";
import {waitMs} from "./pending-changes.js";
import {formatTime, send, setStatus} from "./result-view.js";

const element = id => document.getElementById(id);
const siteAccess = {origins: ["http://*/*", "https://*/*"]};
const names = {
  firstVisit: "first-visit protection", strictSearch: "strict search", youtube: "YouTube Restricted Mode",
  embeds: "embedded page checks", commitment: "Commitment mode"
};

function makeButton(text, onclick, primary = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  if (primary) button.className = "button-primary";
  button.onclick = onclick;
  return button;
}

export function waitText({availableAt}, action) {
  return Date.now() < availableAt ? `You can ${action} after ${formatTime(availableAt)}.`
    : `The wait is over. Confirm by ${formatTime(availableAt + waitMs)} to ${action}, or the request lapses.`;
}

// Each optional protection has the same controls: turn on now, turn off after a day.
const rows = Object.fromEntries([...document.querySelectorAll("[data-protection]")].map(details => {
  const name = details.dataset.protection;
  const wait = document.createElement("p");
  const actions = details.querySelector(".actions");
  const feedback = document.createElement("p");
  wait.className = feedback.className = "feedback";
  wait.setAttribute("role", "status");
  feedback.setAttribute("role", "status");
  details.querySelector(".more").before(wait, feedback);
  return [name, {state: details.querySelector(".tag"), wait, actions, feedback}];
}));
let busy = false;
let latest;
let privateAllowed;
let checkProblem = false;

async function change(name, action) {
  if (busy) return;
  const label = names[name];
  if (action === "enable" && !latest?.[name].enabled && !await ask({title: `Turn on ${label}?`, confirm: "Turn on",
    text: "It starts right away. Turning it off later takes 24 hours and a second confirmation."})) return;
  if (action === "confirm" && !await askAgain(`Still want to turn off ${label}?`, "It stays on unless you turn it off now.", "Turn it off")) return;
  if (busy) return;
  busy = true;
  const {actions, feedback} = rows[name];
  for (const button of actions.children) button.disabled = true;
  setStatus(feedback, "Saving change…", "checking");
  let reloading = false;
  try {
    // Ask before any other work, because the browser only accepts a request right after a click.
    if (action === "enable" && name !== "commitment" && !await chrome.permissions.request(siteAccess)) {
      throw new Error("Website access was declined, so this protection is off.");
    }
    const status = await send({type: "change-protection", name, action});
    reloading = status.reloading === true;
    renderProtections(status);
    setStatus(feedback, reloading ? "Refreshing DNS access…" : "", "checking");
    if (reloading) setTimeout(() => location.reload(), 750);
  } catch (error) {
    await refreshProtections();
    setStatus(feedback, error.message, "error");
  } finally {
    busy = false;
    if (!reloading) for (const button of actions.children) button.disabled = false;
  }
}

// The first of these that is off is suggested as the next step.
const suggestions = {
  firstVisit: "Next step: turn on First-visit protection, so sites are checked before they load.",
  strictSearch: "Next step: turn on Strict search, so explicit results stay hidden.",
  embeds: "Next step: turn on Embedded pages, so players inside other sites are checked too."
};

function showSummary() {
  if (!latest) return;
  const total = Object.keys(rows).length;
  const on = Object.keys(rows).filter(name => latest[name].enabled && !latest[name].needsAccess).length;
  const blockedAccess = Object.keys(rows).find(name => latest[name].needsAccess);
  const next = blockedAccess ?? Object.keys(suggestions).find(name => !latest[name].enabled);
  element("protection-summary").dataset.state = blockedAccess || checkProblem ? "waiting" : "ok";
  element("summary-title").textContent = checkProblem ? "The latest site check could not finish."
    : `Filtering is on. ${on} of ${total} extra protections are on.`;
  element("summary-next").textContent = checkProblem ? "Sites are paused until a filter answers. Open DNS filters to see which ones replied."
    : blockedAccess ? `${names[next][0].toUpperCase() + names[next].slice(1)} needs website access to work.`
    : next ? suggestions[next]
    : privateAllowed === false ? "Private windows are not filtered yet. See Cover the gaps below."
    : "Every site you open is checked with your DNS filters.";
  const action = element("summary-action");
  action.hidden = !next || checkProblem;
  action.textContent = blockedAccess ? "Allow website access" : "Turn on";
  if (next) action.setAttribute("aria-label", `${action.textContent}: ${names[next]}`);
  action.onclick = () => void change(next, "enable");
}
// Only a check that could not finish changes the summary. A blocked site is a success.
export function showCheckProblem(state) {
  checkProblem = ["unavailable", "check-error", "error"].includes(state);
  showSummary();
}
export function showPrivateSummary(allowed) {
  privateAllowed = allowed;
  showSummary();
}

for (const toggle of document.querySelectorAll("[aria-controls$='-panel']")) {
  toggle.addEventListener("click", () => {
    const panel = element(toggle.getAttribute("aria-controls"));
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
  });
}

function renderProtections(status) {
  latest = status;
  showSummary();
  const deadlines = [];
  for (const [name, {state, wait, actions}] of Object.entries(rows)) {
    const {enabled, needsAccess, releasable, pending} = status[name];
    const ready = pending && Date.now() >= pending.availableAt;
    setStatus(state, needsAccess ? "Needs website access" : enabled ? pending ? "On · Turning off" : "On" : "Off",
      needsAccess || pending ? "waiting" : enabled ? "on" : "ready");
    setStatus(wait, enabled && pending ? waitText(pending, "turn this off") : "", "waiting");
    const buttons = [];
    if (!enabled) buttons.push(makeButton("Turn on", () => void change(name, "enable"), true));
    if (needsAccess) buttons.push(makeButton("Allow website access", () => void change(name, "enable"), true));
    if (enabled && !pending) buttons.push(makeButton("Request to turn off", () => void change(name, "request")));
    if (enabled && pending) {
      buttons.push(makeButton("Keep it on", () => void change(name, "cancel"), true));
      if (ready) buttons.push(makeButton("Confirm turning off", () => void change(name, "confirm")));
      deadlines.push(pending.availableAt, pending.availableAt + waitMs);
    }
    if (releasable) buttons.push(makeButton("Release website access", () => void change(name, "release")));
    for (const button of buttons) button.setAttribute("aria-label", `${button.textContent}: ${names[name]}`);
    const focused = actions.contains(document.activeElement);
    actions.replaceChildren(...buttons);
    if (focused) buttons[0]?.focus();
  }
  element("delay-on").hidden = !status.commitment.enabled;
  element("delay-off").hidden = status.commitment.enabled;
  scheduleRefresh("protections", deadlines, refreshProtections);
}

const timers = {};
function scheduleRefresh(key, deadlines, refresh) {
  clearTimeout(timers[key]);
  const next = Math.min(...deadlines.filter(time => time > Date.now()));
  if (Number.isFinite(next)) timers[key] = setTimeout(refresh, next - Date.now() + 50);
}

async function refreshProtections() {
  try {
    renderProtections(await send({type: "protection-status"}));
  } catch (error) {
    for (const {state, feedback} of Object.values(rows)) {
      setStatus(state, "Unavailable", "unavailable");
      setStatus(feedback, error.message, "error");
    }
  }
}

const blockForm = element("block-form");
const blockFeedback = element("block-feedback");

async function changeBlockList(action, hostname) {
  setStatus(blockFeedback, "Saving change…", "checking");
  try {
    renderBlockList(await send({type: "change-block-list", action, hostname}));
    if (action === "add") blockForm.reset();
    setStatus(blockFeedback, {
      add: `${hostname} is blocked.`,
      request: `Removal requested. ${hostname} stays blocked during the wait.`,
      cancel: `${hostname} stays on your block list.`,
      confirm: `${hostname} was removed from your block list.`
    }[action], "ok");
  } catch (error) {
    setStatus(blockFeedback, error.message, "error");
  }
}

async function confirmRemoval(host) {
  if (await askAgain(`Still want to unblock ${host}?`, "It stays blocked unless you remove it now.", "Remove")) void changeBlockList("confirm", host);
}

function renderBlockList({sites}) {
  const deadlines = [];
  element("block-list").replaceChildren(...sites.map(({host, pending}) => {
    const row = document.createElement("div");
    const label = document.createElement("p");
    const name = document.createElement("strong");
    const detail = document.createElement("small");
    name.textContent = host;
    detail.textContent = pending ? waitText(pending, "remove this site") : "Includes subdomains";
    label.append(name, detail);
    const actions = document.createElement("div");
    actions.className = "actions";
    if (!pending) actions.append(makeButton("Request removal", () => void changeBlockList("request", host)));
    else {
      actions.append(makeButton("Keep blocked", () => void changeBlockList("cancel", host)));
      if (Date.now() >= pending.availableAt) actions.append(makeButton("Remove", () => void confirmRemoval(host)));
      deadlines.push(pending.availableAt, pending.availableAt + waitMs);
    }
    for (const button of actions.children) button.setAttribute("aria-label", `${button.textContent}: ${host}`);
    row.append(label, actions);
    return row;
  }));
  element("empty-block-list").hidden = sites.length > 0;
  scheduleRefresh("blocks", deadlines, refreshBlockList);
}

async function refreshBlockList() {
  try {
    renderBlockList(await send({type: "block-list"}));
  } catch (error) {
    setStatus(blockFeedback, error.message, "error");
  }
}

blockForm.addEventListener("submit", async event => {
  event.preventDefault();
  let host;
  try {
    const value = element("block-host").value.trim();
    host = blockHostname(value.includes("://") ? new URL(value).hostname : value);
  } catch {
    setStatus(blockFeedback, "Enter a public website, such as example.com.", "error");
    return;
  }
  if (await ask({title: "Block this site?", confirm: "Block site",
    text: `This blocks ${host} and all its subdomains now. Removing it later takes 24 hours.`})) void changeBlockList("add", host);
});

const pageForm = element("block-page-form");
function fillBlockPage(settings) {
  for (const [name, value] of Object.entries(settings)) {
    const input = pageForm.elements[name];
    if (input.type === "checkbox") input.checked = value;
    else input.value = value;
  }
}
const pageDraft = () => ({...Object.fromEntries(new FormData(pageForm)), pause: pageForm.elements.pause.checked});
// The preview shows what is in the form, saved or not.
element("preview-block-page").addEventListener("click", async () => {
  const feedback = element("block-page-feedback");
  try {
    await chrome.storage.session.set({[previewKey]: blockPageSettings(pageDraft())});
    await chrome.tabs.create({url: chrome.runtime.getURL("blocked.html#preview-draft")});
    feedback.textContent = "";
  } catch (error) {
    setStatus(feedback, error.message, "error");
  }
});
pageForm.addEventListener("submit", async event => {
  event.preventDefault();
  const feedback = element("block-page-feedback");
  const settings = pageDraft();
  try {
    fillBlockPage(await send({type: "save-block-page", settings}));
    setStatus(feedback, "Block page saved.", "ok");
  } catch (error) {
    setStatus(feedback, error.message, "error");
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || busy) return;
  if (changes.protections || changes.pendingChanges || changes.exceptionDelay) void refreshProtections();
  if (changes.blockedSites || changes.pendingChanges) void refreshBlockList();
});
chrome.permissions.onAdded.addListener(() => { if (!busy) void refreshProtections(); });
chrome.permissions.onRemoved.addListener(() => { if (!busy) void refreshProtections(); });
window.addEventListener("focus", () => { if (!busy) void refreshProtections(); });
void refreshProtections();
void refreshBlockList();
readBlockPage().then(fillBlockPage, () => {
  setStatus(element("block-page-feedback"), "Couldn’t load your block page.", "error");
});
