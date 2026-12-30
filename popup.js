import {renderAnswers, setStatus} from "./result-view.js";
import {blockListLabel} from "./block-list.js";
import {answerCount, isPersonalProviderLabel} from "./providers.js";

const byId = id => document.getElementById(id);
const verdicts = {
  ok: ["Site allowed", "The filters that answered allowed this site."],
  partial: ["Site allowed", "The filters that answered allowed this site."],
  blocked: ["Site blocked", "A family filter stopped this visit."],
  unavailable: ["Site paused", "The filters could not verify this site."],
  "check-error": ["Extension check failed", "DNS Tab Badger couldn’t complete the check. Try again or close the tab."],
  refused: ["Lookup refused", "A provider declined the lookup."],
  nxdomain: ["Domain not found", "A provider could not find this domain."],
  exception: ["Exception applied", "A saved exception covers this hostname."],
  checking: ["Checking this site…", "Waiting for a DNS decision."],
  unchecked: ["No decision yet", "There’s no recorded check for this page. It may have been open before the extension started."],
  empty: ["No website here", "This tab isn’t showing a public website, so there’s nothing to check."],
  error: ["Could not stop the site", "Close the affected tab."]
};
const icons = {
  ok: "check", partial: "check", exception: "check", blocked: "stop", unavailable: "pause",
  refused: "alert", nxdomain: "alert", "check-error": "alert", error: "alert", checking: "wait"
};
const protectionNames = {
  firstVisit: "First visit", strictSearch: "Strict search", embeds: "Embedded pages", youtube: "YouTube"
};
let retryToken;
let identity;
let revision = 0;
let blockHost;

function formatTime(time) {
  const date = new Date(time);
  const today = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(undefined, {hour:"2-digit", minute:"2-digit",
    ...(today ? {} : {day:"numeric",month:"short"})}).format(date);
}

// Draws one segment per filter, so the replies can be read without opening the list.
function renderMeter() {
  byId("meter").replaceChildren(...[...byId("answers").querySelectorAll("dd")].map(reply => {
    const segment = document.createElement("span");
    segment.dataset.state = reply.dataset.state;
    return segment;
  }));
}

// A silent filter is only a problem when the site could not be verified or the filter usually answers.
function quietReplies({state, missing}) {
  if (!["ok", "partial", "blocked"].includes(state)) return;
  for (const row of byId("answers").children) {
    const [name, reply] = row.children;
    if (["unavailable", "pending"].includes(reply.dataset.state) &&
      (state === "blocked" || !missing?.includes(name.textContent))) reply.dataset.state = "quiet";
  }
}

function renderProtections(protections) {
  byId("protections").hidden = !protections;
  if (!protections) return;
  const names = Object.keys(protectionNames);
  const on = names.filter(name => protections[name].enabled && !protections[name].needsAccess);
  const waiting = names.filter(name => protections[name].needsAccess).length;
  byId("protections-count").textContent = `${on.length} of ${names.length} on` +
    (waiting ? ` · ${waiting} ${waiting === 1 ? "needs" : "need"} access` : "");
  byId("protection-chips").replaceChildren(...names.map(name => {
    const chip = document.createElement("span");
    const {enabled, needsAccess} = protections[name];
    chip.className = "protection-chip";
    chip.dataset.state = needsAccess ? "waiting" : enabled ? "on" : "off";
    const reply = document.createElement("span");
    reply.className = "sr-only";
    reply.textContent = needsAccess ? ": needs website access. " : enabled ? ": on. " : ": off. ";
    chip.append(protectionNames[name], reply);
    return chip;
  }));
}

function render({verdict, onNotice, retryToken:token, lockEnabled, blockHost:host, protections}) {
  const {state, hostname, provider, answers, missing, rule, checkedAt, until} = verdict;
  const [title, summary] = verdicts[state] || verdicts.unchecked;
  const nextIdentity = [hostname, state, onNotice, token].join("|");
  if (identity !== nextIdentity) {
    byId("breakdown").open = false;
    byId("feedback").textContent = "";
    byId("block-panel").hidden = true;
    identity = nextIdentity;
  }
  retryToken = token;
  blockHost = host;
  byId("block").hidden = !host || !byId("block-panel").hidden;
  byId("block").textContent = host ? `Block ${host}` : "";
  byId("retry").hidden = !token;
  byId("check").hidden = state !== "unchecked" || !hostname;
  byId("verdict").dataset.state = state;
  byId("verdict-icon").setAttribute("href", "#icon-" + (icons[state] || "globe"));
  byId("context").textContent = onNotice || state === "blocked" ? "Site notice" : hostname || "This tab";
  byId("result").textContent = title;
  let explanation = summary;
  const {answered, total} = answerCount(answers);
  if (state === "ok" && total) explanation = answered === total ? `All ${total} filters allowed this site.`
    : `${provider || `${answered} filters`} allowed this site. The others don’t usually answer on this network.`;
  if (state === "partial" && missing?.length) explanation = `Allowed, but ${missing.join(" and ")} did not answer this time.`;
  if (state === "blocked" && provider) explanation = provider + " blocked this hostname.";
  if (provider === blockListLabel) explanation = "This site is on your own block list.";
  if (isPersonalProviderLabel(provider)) {
    const name = provider.slice("Custom ".length);
    if (state === "partial") explanation = `Your ${name} profile allowed this site. ${missing?.length ? missing.join(" and ") + " did not answer this time." : "Another filter found no address for it."}`;
    if (state === "unavailable") explanation = `Your required ${name} profile could not verify this site.`;
  }
  if (state === "exception" && rule) explanation = rule === hostname ? "Your exception for this hostname skipped the DNS check." : "Covered by the subdomain exception for " + rule + ".";
  byId("explanation").textContent = explanation;
  byId("timing").hidden = !checkedAt;
  byId("timing").textContent = checkedAt ? ["Checked " + formatTime(checkedAt), until && "Saved until " + formatTime(until)].filter(Boolean).join(" · ") : "";
  const privateHost = onNotice || state === "blocked";
  byId("subject").hidden = !privateHost;
  byId("subject").textContent = privateHost ? hostname : "";
  renderAnswers(byId("answers"), answers);
  quietReplies(verdict);
  renderMeter();
  byId("breakdown-title").textContent = total ? "DNS filters" : "Show the site’s name";
  byId("answered").textContent = total ? `${answered} of ${total} answered` : "";
  byId("breakdown").hidden = !privateHost && byId("answers").hidden;
  byId("lock").hidden = !lockEnabled;
  renderProtections(protections);
}

async function refresh() {
  const request = ++revision;
  try {
    const data = await chrome.runtime.sendMessage({type:"tab-status"});
    if (!data?.verdict) throw Error();
    if (request === revision) render(data);
  } catch {
    if (request === revision) {
      render({verdict:{state:"unchecked"}});
      setStatus(byId("feedback"), "Couldn’t read this tab’s status.", "error");
    }
  }
}
async function runCheck(button, message, progress) {
  button.disabled = true;
  setStatus(byId("feedback"), progress, "checking");
  try {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply || reply.error) throw Error(reply?.error || "Couldn’t complete the check.");
    await refresh();
    byId("feedback").textContent = "";
  } catch (error) {
    setStatus(byId("feedback"), error.message, "error");
  } finally {
    button.disabled = false;
  }
}
byId("retry").onclick = () => runCheck(byId("retry"), {type:"retry", token:retryToken}, "Checking again…");
byId("check").onclick = () => runCheck(byId("check"), {type:"check-tab"}, "Checking this site…");
function showBlockPanel(open) {
  byId("block-panel").hidden = !open;
  byId("block").hidden = open || !blockHost;
  if (open) {
    byId("block-question").textContent = `Block ${blockHost}?`;
    byId("block-no").focus();
  } else byId("block").focus();
}
byId("block").onclick = () => showBlockPanel(true);
byId("block-no").onclick = () => showBlockPanel(false);
byId("block-yes").onclick = async () => {
  await runCheck(byId("block-yes"), {type:"block-tab", hostname:blockHost}, "Blocking this site…");
  if (byId("feedback").textContent === "") byId("block-panel").hidden = true;
};
async function openSettings(open) {
  try {
    await open();
  } catch {
    setStatus(byId("feedback"), "Couldn’t open settings. Try again.", "error");
  }
}
byId("open").onclick = () => openSettings(() => chrome.runtime.openOptionsPage());
byId("protections").onclick = () => openSettings(() => chrome.tabs.create({url: chrome.runtime.getURL("settings.html#/overview")}));
chrome.storage.onChanged.addListener((changes,area) => {
  if ((area === "local" && changes.settingsLock) || (area === "session" &&
    Object.keys(changes).some(key => key.startsWith("verdict:") || key.startsWith("notice:")))) void refresh();
});
chrome.tabs.onActivated.addListener(refresh);
chrome.tabs.onUpdated.addListener((id, change) => { if (change.url || change.status === "complete") void refresh(); });
void refresh();
