import {readBlockPage} from "./block-page.js";
import {blockHostname} from "./block-list.js";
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
    : `The wait is over. Confirm by ${formatTime(availableAt + 24 * 60 * 60 * 1000)} to ${action}, or the request lapses.`;
}

// Each optional protection has the same controls: turn on now, turn off after a day.
const rows = Object.fromEntries([...document.querySelectorAll("[data-protection]")].map(details => {
  const name = details.dataset.protection;
  const wait = document.createElement("p");
  const actions = document.createElement("div");
  const feedback = document.createElement("p");
  wait.className = feedback.className = "feedback";
  actions.className = "actions";
  wait.setAttribute("role", "status");
  feedback.setAttribute("role", "status");
  details.querySelector(".disclosure-body").append(wait, actions, feedback);
  return [name, {state: details.querySelector(".tag"), wait, actions, feedback}];
}));
let busy = false;

async function change(name, action) {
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

function renderProtections(status) {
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
      deadlines.push(pending.availableAt, pending.availableAt + 24 * 60 * 60 * 1000);
    }
    if (releasable) buttons.push(makeButton("Release website access", () => void change(name, "release")));
    for (const button of buttons) button.setAttribute("aria-label", `${button.textContent}: ${names[name]}`);
    const focused = actions.contains(document.activeElement);
    actions.replaceChildren(...buttons);
    if (focused) buttons[0]?.focus();
  }
  element("exception-delay-note").textContent = status.commitment.enabled
    ? "Commitment mode is on. New exceptions and wider scopes wait 24 hours."
    : "New exceptions apply right away. Turn on Commitment mode under Protection to make them wait 24 hours.";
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
const blockDialog = element("block-dialog");
const blockFeedback = element("block-feedback");
let blockDraft;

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
      if (Date.now() >= pending.availableAt) actions.append(makeButton("Remove", () => void changeBlockList("confirm", host)));
      deadlines.push(pending.availableAt, pending.availableAt + 24 * 60 * 60 * 1000);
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

blockForm.addEventListener("submit", event => {
  event.preventDefault();
  try {
    const value = element("block-host").value.trim();
    blockDraft = blockHostname(value.includes("://") ? new URL(value).hostname : value);
    element("block-prompt").textContent = `This blocks ${blockDraft} and all its subdomains now. Removing it later takes 24 hours.`;
    blockDialog.returnValue = "cancel";
    blockDialog.showModal();
  } catch {
    setStatus(blockFeedback, "Enter a public website, such as example.com.", "error");
  }
});
blockDialog.addEventListener("close", () => {
  if (blockDialog.returnValue === "confirm") void changeBlockList("add", blockDraft);
});

const pageForm = element("block-page-form");
function fillBlockPage(settings) {
  for (const [name, value] of Object.entries(settings)) {
    const input = pageForm.elements[name];
    if (input.type === "checkbox") input.checked = value;
    else input.value = value;
  }
}
pageForm.addEventListener("submit", async event => {
  event.preventDefault();
  const feedback = element("block-page-feedback");
  const settings = {...Object.fromEntries(new FormData(pageForm)), pause: pageForm.elements.pause.checked};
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
