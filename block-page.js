const storageKey = "blockPage";
export const previewKey = "blockPagePreview";

function webAddress(value) {
  try {
    const url = new URL(value.includes("://") ? value : "https://" + value);
    return ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".") && !url.username ? url.href : null;
  } catch {
    return null;
  }
}

export function contactLink(value) {
  if (/^[^\s@:/?&]+@[^\s@:/?&]+\.[^\s@:/?&]+$/.test(value)) return "mailto:" + value;
  if (/^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length >= 3) return "tel:" + value.replace(/[^\d+]/g, "");
  return webAddress(value);
}

const text = (value, limit) => (typeof value === "string" ? value : "").trim().slice(0, limit);

export function blockPageSettings(input = {}) {
  const settings = {
    message: text(input.message, 300),
    destination: text(input.destination, 2048),
    contactName: text(input.contactName, 60),
    contact: text(input.contact, 200),
    pause: input.pause !== false
  };
  if (settings.destination) {
    settings.destination = webAddress(settings.destination);
    if (!settings.destination) throw new Error("Enter a website address for the place to go, such as example.com.");
  }
  if (settings.contact && !contactLink(settings.contact)) {
    throw new Error("Enter a phone number, email address or website for the contact.");
  }
  if (settings.contactName && !settings.contact) throw new Error("Add a phone number, email address or website for the contact.");
  return settings;
}

export async function readBlockPage() {
  return blockPageSettings((await chrome.storage.local.get(storageKey))[storageKey]);
}

export async function readBlockPagePreview() {
  return blockPageSettings((await chrome.storage.session.get(previewKey))[previewKey]);
}

export async function saveBlockPage(input) {
  const settings = blockPageSettings(input);
  await chrome.storage.local.set({[storageKey]: settings});
  return settings;
}
