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
  empty: ["No website to check", "Checks apply to public website hostnames."],
  error: ["Could not stop the site", "Close the affected tab."]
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

function render({verdict, onNotice, retryToken:token, lockEnabled, blockHost:host}) {
  const {state, hostname, provider, answers, missing, rule, checkedAt, until, allCached} = verdict;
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
  byId("retry").hidden = !token;
  byId("check").hidden = state !== "unchecked" || !hostname;
  byId("verdict").dataset.state = state;
  byId("context").textContent = onNotice || state === "blocked" ? "This tab · Site notice" : hostname || "This tab";
  byId("result").textContent = title;
  let explanation = summary;
  const {answered, total} = answerCount(answers);
  if (state === "ok" && total) explanation = answered === total ? `All ${total} filters allowed this site.`
    : `${answered} of ${total} filters answered, as usual on this network.`;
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
  byId("timing").textContent = checkedAt ? [(allCached ? "Saved check" : "Checked") + " " + formatTime(checkedAt), until && "Cache expiry " + formatTime(until)].filter(Boolean).join(" · ") : "";
  const privateHost = onNotice || state === "blocked";
  byId("subject").hidden = !privateHost;
  byId("subject").textContent = privateHost ? hostname : "";
  renderAnswers(byId("answers"), answers);
  byId("breakdown").hidden = !privateHost && byId("answers").hidden;
  byId("lock").hidden = !lockEnabled;
  byId("lock").textContent = lockEnabled ? "Password protected" : "";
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
byId("open").onclick = async () => {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    setStatus(byId("feedback"), "Couldn’t open settings. Try again.", "error");
  }
};
chrome.storage.onChanged.addListener((changes,area) => {
  if ((area === "local" && changes.settingsLock) || (area === "session" &&
    Object.keys(changes).some(key => key.startsWith("verdict:") || key.startsWith("notice:")))) void refresh();
});
chrome.tabs.onActivated.addListener(refresh);
chrome.tabs.onUpdated.addListener((id, change) => { if (change.url || change.status === "complete") void refresh(); });
void refresh();
