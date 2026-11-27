const byId = id => document.getElementById(id);
const verdicts = {
  ok: ["Site allowed", "The filters that answered allowed this site."],
  partial: ["Site allowed", "Some filters could not verify the site at the time of this check."],
  blocked: ["Site blocked", "A family filter stopped this visit."],
  unavailable: ["Site paused", "The filters could not verify this site."],
  "check-error": ["Extension check failed", "DNS Tab Badger couldn’t complete the check. Try again or close the tab."],
  refused: ["Lookup refused", "A provider declined the lookup."],
  nxdomain: ["Domain not found", "A provider could not find this domain."],
  exception: ["Exception applied", "A saved exception covers this hostname."],
  checking: ["Checking this site…", "Waiting for a DNS decision."],
  unchecked: ["No decision yet", "There’s no recorded check for this page."],
  empty: ["No website to check", "Checks apply to public website hostnames."],
  error: ["Could not stop the site", "Close the affected tab."]
};
const labels = {
  allowed: "Allowed", unavailable: "Unavailable", blocked: "Blocked", pending: "Pending at decision time",
  refused: "Refused", nxdomain: "Domain not found", "no-address": "No address"
};
let retryToken;
let identity;
let revision = 0;

function formatTime(time) {
  const date = new Date(time);
  const today = new Date().toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(undefined, {hour:"2-digit", minute:"2-digit",
    ...(today ? {} : {day:"numeric",month:"short"})}).format(date);
}

function render({verdict, onNotice, retryToken:token, lockEnabled}) {
  const {state, hostname, provider, answers, rule, checkedAt, until, allCached} = verdict;
  const [title, summary] = verdicts[state] || verdicts.unchecked;
  const nextIdentity = [hostname, state, onNotice, token].join("|");
  if (identity !== nextIdentity) {
    byId("breakdown").open = false;
    byId("feedback").textContent = "";
    identity = nextIdentity;
  }
  retryToken = token;
  byId("retry").hidden = !token;
  byId("verdict").dataset.state = state;
  byId("context").textContent = onNotice || state === "blocked" ? "This tab · Site notice" : hostname || "This tab";
  byId("result").textContent = title;
  let explanation = summary;
  if (state === "blocked" && provider) explanation = provider + " blocked this hostname.";
  if (state === "partial" && provider === "Custom Control D") explanation = "Your Control D profile allowed this site. Some public filters could not verify it.";
  if (state === "unavailable" && provider === "Custom Control D") explanation = "Your required Control D connection could not verify this site.";
  if (state === "exception" && rule) explanation = rule === hostname ? "Your exception for this hostname skipped the DNS check." : "Covered by the subdomain exception for " + rule + ".";
  byId("explanation").textContent = explanation;
  byId("timing").hidden = !checkedAt;
  byId("timing").textContent = checkedAt ? [(allCached ? "Saved check" : "Checked") + " " + formatTime(checkedAt), until && "Cache expiry " + formatTime(until)].filter(Boolean).join(" · ") : "";
  const privateHost = onNotice || state === "blocked";
  byId("subject").hidden = !privateHost;
  byId("subject").textContent = privateHost ? hostname : "";
  const list = byId("answers");
  list.replaceChildren();
  for (const [name,result] of Object.entries(answers || {})) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = name;
    value.textContent = labels[result] || "Unknown";
    row.append(term,value);
    list.append(row);
  }
  byId("breakdown").hidden = !privateHost && !list.childElementCount;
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
      byId("feedback").textContent = "Couldn’t read this tab’s status.";
    }
  }
}
byId("retry").onclick = async () => {
  const button = byId("retry");
  button.disabled = true;
  byId("feedback").textContent = "Checking again…";
  try {
    const reply = await chrome.runtime.sendMessage({type:"retry", token:retryToken});
    if (!reply || reply.error) throw Error(reply?.error || "Couldn’t retry the check.");
    await refresh();
    byId("feedback").textContent = "";
  } catch (error) { byId("feedback").textContent = error.message; }
  finally { button.disabled = false; }
};
byId("open").onclick = () => chrome.runtime.openOptionsPage();
chrome.storage.onChanged.addListener((changes,area) => {
  if ((area === "local" && changes.settingsLock) || (area === "session" &&
    Object.keys(changes).some(key => key.startsWith("verdict:") || key.startsWith("notice:")))) void refresh();
});
chrome.tabs.onActivated.addListener(refresh);
chrome.tabs.onUpdated.addListener((id, change) => { if (change.url || change.status === "complete") void refresh(); });
void refresh();
