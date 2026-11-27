const again = document.getElementById("again");
async function check() {
  again.hidden = true;
  document.getElementById("message").textContent = "Waiting for a filter decision…";
  try {
    const response = await chrome.runtime.sendMessage({type:"first-visit-check"});
    if (!response || response.error) throw Error(response?.error || "The extension could not complete the check.");
    if (response.resume) location.replace(response.resume);
  } catch (error) {
    document.getElementById("message").textContent = error.message;
    again.hidden = false;
  }
}
again.onclick = check;
document.getElementById("leave").onclick = async () => {
  const tab = await chrome.tabs.getCurrent();
  await chrome.tabs.update(tab.id, {url:"chrome://newtab/"});
};
void check();
