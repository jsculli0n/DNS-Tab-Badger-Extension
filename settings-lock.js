import {exceptionSettings} from "./exceptions.js";
import {cancelChange, finishChange, pendingChange, requestChange} from "./pending-changes.js";

const key = "settingsLock";
const grantKey = "unlockedSettingsDocument";
async function derive(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return [...new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", iterations:600000, salt:new Uint8Array(salt)}, material, 256))];
}

export async function settingsAccess(type, password, documentId) {
  const lock = (await chrome.storage.local.get(key))[key];
  const grant = (await chrome.storage.session.get(grantKey))[grantKey];
  const unlocked = !lock || (Boolean(documentId) && grant === documentId);
  if (type === "lock-status") return {enabled:Boolean(lock), unlocked, pending: lock ? await pendingChange(key) : null};
  if (type === "unlock") {
    if (!documentId || !lock || typeof password !== "string") throw Error("Reopen settings and try again.");
    const check = await derive(password, lock.salt);
    if (!check.every((v,i) => v === lock.hash[i])) throw Error("Incorrect password.");
    await chrome.storage.session.set({[grantKey]:documentId});
    return {};
  }
  if (!unlocked) throw Error("Unlock the settings tab to continue.");
  if (type === "enable-lock") {
    if (lock || typeof password !== "string" || password.length < 8) throw Error("Choose a password with at least 8 characters.");
    const salt = [...crypto.getRandomValues(new Uint8Array(16))];
    const hash = await derive(password, salt);
    await chrome.storage.session.remove(grantKey);
    await chrome.storage.local.set({[key]:{salt,hash}});
  } else if (type === "keep-lock") {
    await cancelChange(key);
  } else if (type === "disable-lock" && (await exceptionSettings()).exceptionDelay.enabled &&
      !(Date.now() >= (await pendingChange(key))?.availableAt)) {
    return requestChange(key);
  } else if (type === "lock-now" || type === "disable-lock") {
    await chrome.storage.session.remove(grantKey);
    if (type === "disable-lock") {
      await chrome.storage.local.remove(key);
      await finishChange(key);
    }
  }
  return {};
}
