import {setStatus} from "./result-view.js";

const card = document.getElementById("checking-card");
const title = document.getElementById("checking-title");
const message = document.getElementById("message");
const again = document.getElementById("again");

async function check() {
  again.hidden = true;
  card.dataset.state = "checking";
  title.textContent = "Checking this site";
  message.textContent = "Waiting for a filter decision…";
  document.title = "Checking site · DNS Tab Badger";
  try {
    const response = await chrome.runtime.sendMessage({type:"first-visit-check"});
    if (!response || response.error) throw Error(response?.error || "The extension could not complete the check.");
    if (response.resume) location.replace(response.resume);
  } catch (error) {
    card.dataset.state = "check-error";
    title.textContent = "Site check failed";
    message.textContent = error.message;
    document.title = "Site check failed · DNS Tab Badger";
    again.hidden = false;
  }
}
again.onclick = check;
document.getElementById("leave").onclick = async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
  } catch {
    setStatus(document.getElementById("leave-status"), "Close this tab to leave the site.", "error");
  }
};
void check();
