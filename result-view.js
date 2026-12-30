const answerLabels = {
  allowed: "Allowed",
  blocked: "Blocked",
  unavailable: "Unavailable",
  pending: "Pending at decision time",
  nxdomain: "Domain not found",
  refused: "Refused",
  "no-address": "No address"
};

export async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response) throw new Error("The extension did not respond. Reopen this panel and try again.");
  if (response.error) throw new Error(response.error);
  return response;
}

export function formatTime(time) {
  return new Date(time).toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
}

export function answerLabel(result) {
  return Object.hasOwn(answerLabels, result) ? answerLabels[result] : "Unknown reply";
}

export function setStatus(element, text, state = "ready") {
  element.dataset.state = state;
  element.textContent = text;
}

export function renderAnswers(list, answers) {
  list.replaceChildren();
  for (const [name, result] of Object.entries(answers || {})) {
    const row = document.createElement("div");
    const provider = document.createElement("dt");
    const reply = document.createElement("dd");
    provider.textContent = name;
    reply.className = "tag";
    setStatus(reply, answerLabel(result), result);
    row.append(provider, reply);
    list.append(row);
  }
  list.hidden = !list.childElementCount;
}
