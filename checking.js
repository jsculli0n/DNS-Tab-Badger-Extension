import {send, setStatus} from "./result-view.js";

const page = document.getElementById("checking-page");
const card = document.getElementById("checking-card");
const title = document.getElementById("checking-title");
const message = document.getElementById("message");
const again = document.getElementById("again");
const back = document.getElementById("back");

// A download or an empty reply never replaces this page, which would otherwise stay blank.
function showStillHere() {
  page.hidden = false;
  card.dataset.state = "ok";
  title.textContent = "Site allowed";
  message.textContent = "This site is still opening. If it started a download, you can go back.";
  document.title = "Site allowed · DNS Tab Badger";
  back.hidden = history.length < 2;
}

async function check() {
  again.hidden = true;
  back.hidden = true;
  card.dataset.state = "checking";
  title.textContent = "Checking this site";
  message.textContent = "Waiting for a filter decision…";
  const showChecking = () => {
    page.hidden = false;
    document.title = "Checking site · DNS Tab Badger";
  };
  // Quick decisions can resume before the checking screen appears.
  let reveal;
  if (page.hidden) reveal = setTimeout(showChecking, 400);
  else showChecking();
  try {
    const {resume} = await send({type:"first-visit-check"});
    if (resume) {
      location.replace(resume);
      setTimeout(showStillHere, 3000);
    }
  } catch (error) {
    page.hidden = false;
    card.dataset.state = "check-error";
    title.textContent = "Site check failed";
    message.textContent = error.message;
    document.title = "Site check failed · DNS Tab Badger";
    again.hidden = false;
  } finally {
    clearTimeout(reveal);
  }
}
again.onclick = check;
back.onclick = () => history.back();
document.getElementById("leave").onclick = async () => {
  try {
    const tab = await chrome.tabs.getCurrent();
    await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
  } catch {
    setStatus(document.getElementById("leave-status"), "Close this tab to leave the site.", "error");
  }
};
void check();
