const id = name => document.getElementById(name);

// Shows the shared dialog. Closing it any other way than the confirm button means no.
export function ask({title, text, confirm, cancel = "Cancel"}) {
  const dialog = id("confirm-dialog");
  id("confirm-title").textContent = title;
  id("confirm-text").textContent = text;
  id("confirm-no").textContent = cancel;
  id("confirm-yes").textContent = confirm;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), {once: true});
  });
}

// The second confirmation, once a 24-hour wait is over.
export function askAgain(title, text, confirm) {
  return ask({title, text: "The 24 hours are over. " + text, confirm, cancel: "Not now"});
}
