import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {setImmediate} from "node:timers/promises";
import {test} from "node:test";
import {endpointUrl} from "../providers.js";

function storage() {
  const data = {};
  return {
    async get(keys) {
      return Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, structuredClone(data[key])]));
    },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(keys) { [keys].flat().forEach(key => delete data[key]); }
  };
}

function event() {
  return {addListener(listener) { this.emit = listener; }};
}

const local = storage();
let localAccess;
local.setAccessLevel = async ({accessLevel}) => { localAccess = accessLevel; };
const session = storage();
const tab = {id: 1};
const getURL = path => `chrome-extension://test/${path}`;
const onMessage = event();
const onBeforeNavigate = event();
const webOrigins = ["http://*/*", "https://*/*"];
const {host_permissions: resolverOrigins} = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const grants = new Set([...webOrigins, ...resolverOrigins]);
const ruleLog = [];
let dynamicRules = [{id: 1}];
let sessionRules = [];
const enabledRulesets = new Set();
const frames = new Map();
const emptiedFrames = [];
const alarms = new Map();
let reloaded = false;
const badge = {};
function updatedRules(rules, {removeRuleIds, addRules = []}) {
  return [...rules.filter(rule => !removeRuleIds.includes(rule.id)), ...addRules];
}
globalThis.chrome = {
  storage: {local, session},
  runtime: {id: "test", getURL, onMessage, onInstalled: event(),
    getManifest() { return {host_permissions: resolverOrigins}; },
    reload() { reloaded = true; for (const origin of resolverOrigins) grants.add(origin); }},
  action: {
    async setBadgeText({tabId, text}) { if (tabId === tab.id) badge.text = text; },
    async setBadgeBackgroundColor({color}) { badge.color = color; },
    async setBadgeTextColor() {},
    async setTitle({tabId, title}) { if (tabId === tab.id) badge.title = title; }
  },
  permissions: {
    onRemoved: event(),
    async contains({origins}) { return origins.every(origin => grants.has(origin)); },
    async remove({origins}) {
      ruleLog.push("permissions");
      for (const origin of origins) grants.delete(origin);
      this.onRemoved.emit({origins});
      return true;
    }
  },
  declarativeNetRequest: {
    async getDynamicRules() { return dynamicRules; },
    async getEnabledRulesets() { return [...enabledRulesets]; },
    async updateEnabledRulesets({enableRulesetIds, disableRulesetIds}) {
      for (const id of enableRulesetIds) enabledRulesets.add(id);
      for (const id of disableRulesetIds) enabledRulesets.delete(id);
    },
    async getSessionRules() { return sessionRules; },
    async updateDynamicRules(changes) { ruleLog.push("dynamic"); dynamicRules = updatedRules(dynamicRules, changes); },
    async updateSessionRules(changes) { ruleLog.push("session"); sessionRules = updatedRules(sessionRules, changes); }
  },
  notifications: {async create() {}},
  alarms: {
    onAlarm: event(),
    async get(name) { return alarms.get(name); },
    async create(name, {when}) { alarms.set(name, {scheduledTime: when}); },
    async clear(name) { return alarms.delete(name); }
  },
  webNavigation: {onBeforeNavigate, onCommitted: event(), onErrorOccurred: event(),
    async getFrame({frameId}) { return frames.get(frameId) ?? null; }},
  scripting: {async executeScript({target}) { emptiedFrames.push(...target.frameIds); }},
  tabs: {
    onRemoved: event(),
    async get() { return {...tab}; },
    async query() { return [{...tab}]; },
    async update(id, {url}) { tab.url = url; }
  }
};

const custom = "https://dns.controld.com/abcd1234/browser";
const approvalAlarm = "first-visit-approval-expiry";
const replacement = "https://dns.controld.com/next-profile";
const requests = [];
let customResult = "allowed";
let publicResult = "unavailable";
let cloudflareResult;
let respondToPublic;
const providerReplies = new Map();
globalThis.fetch = async (input, {signal}) => {
  const url = new URL(input);
  requests.push(url.hostname);
  const isCustom = url.hostname === "dns.controld.com";
  const isCloudflare = url.hostname === "family.cloudflare-dns.com";
  const query = Buffer.from(url.searchParams.get("dns"), "base64url");
  const question = query.subarray(12, query.length - 11);
  const recordType = question.readUInt16BE(question.length - 4);
  const providerReply = providerReplies.get(url.hostname)?.[recordType];
  let result = providerReply ?? (isCustom ? (url.pathname === "/next-profile" ? "blocked" : customResult) :
    (isCloudflare ? cloudflareResult ?? publicResult : publicResult));
  if (result === "unavailable") throw new TypeError("Failed to fetch");
  if (result === "timeout") await new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), {once: true});
  });
  if (result === "pending") result = await new Promise(resolve => { respondToPublic = resolve; });

  const nxdomain = result === "nxdomain";
  const noAddress = result === "no-address" || nxdomain;
  const header = Buffer.from([0, 0, 0x81, nxdomain ? 0x83 : 0x80, 0, 1, 0, noAddress ? 0 : 1, 0, 0, 0, 0]);
  const address = Array.isArray(result) ? result : result === "blocked" ? [0, 0, 0, 0] : [192, 0, 2, 1];
  const answer = Buffer.from([0xc0, 12, 0, recordType, 0, 1, 0, 0, 0, 60, 0, address.length, ...address]);
  if (result.cname) {
    const alias = Buffer.from([0xc0, 12, 0, 5, 0, 1, 0, 0, 0, 60, 0, result.cname.length, ...result.cname]);
    header[7] = 2;
    return new Response(Buffer.concat([header, question, alias, Buffer.from([0xc0, 12, 0, recordType, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, 1])]),
      {headers: {"content-type": "application/dns-message"}});
  }
  const packet = Buffer.concat(noAddress ? [header, question] : [header, question, answer]);
  return new Response(packet, {headers: {"content-type": "application/dns-message"}});
};

await import("../background.js");

function send(type, values = {}, url = getURL("settings.html"), documentId = "settings") {
  const sender = {url, tab: {id: tab.id, url}, frameId: 0, documentId};
  return new Promise(resolve => {
    assert.equal(onMessage.emit({type, ...values}, sender, resolve), true);
  });
}

const day = 24 * 60 * 60_000;
const change = (name, action) => send("change-protection", {name, action});

// Moves a saved request to the end of its wait.
async function endWait(key) {
  const {pendingChanges} = await local.get("pendingChanges");
  pendingChanges[key].availableAt = Date.now();
  await local.set({pendingChanges});
}

async function turnOff(name) {
  await change(name, "request");
  await endWait(name);
  return change(name, "confirm");
}

const gateState = ({firstVisit: {enabled, releasable}, error, reloading}) =>
  error ? {error} : {enabled, releasable, ...(reloading && {reloading})};
const setGate = async enabled => {
  const reply = await (enabled ? change("firstVisit", "enable") : turnOff("firstVisit"));
  return reply.error ? reply : gateState(reply);
};

function check(domain) {
  return send("check-domain", {domain: `https://${domain}`});
}

function hasApprovalRule(url) {
  return sessionRules.some(rule => rule.action?.type === "allow" && rule.priority === 3 &&
    new RegExp(rule.condition.regexFilter, "i").test(url));
}

async function navigate(url) {
  tab.url = url;
  onBeforeNavigate.emit({url, tabId: tab.id, frameId: 0});
  const key = `verdict:${tab.id}`;
  for (let i = 0; i < 10; i++) {
    await setImmediate();
    const verdict = (await session.get(key))[key];
    if (verdict) return verdict;
  }
  assert.fail("No verdict was recorded after navigation");
}

test("a working Control D profile can verify a site during a public DNS outage", async t => {
  t.mock.method(AbortSignal, "timeout", ms => {
    assert.equal(ms, 5000);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);
    return controller.signal;
  });
  assert.equal((await check("example.com")).result, "unavailable");

  requests.length = 0;
  assert.equal((await send("setup-profile", {endpoint: custom})).configured, true);
  assert.deepEqual(requests, ["dns.controld.com"]);
  requests.length = 0;
  publicResult = "timeout";
  const mixed = await check("example.com");
  assert.equal(mixed.result, "allowed");
  assert.equal(mixed.provider, "Custom Control D");
  assert.equal(mixed.unavailable.length, 4);
  assert.equal(new Set(requests).size, 5);
  assert.equal(mixed.until - mixed.checkedAt, 5 * 60_000);

  customResult = "unavailable";
  publicResult = "allowed";
  const missingProfile = await check("example.com");
  assert.equal(missingProfile.result, "unavailable");
  assert.equal(missingProfile.provider, "Custom Control D");
  customResult = "allowed";

  cloudflareResult = "no-address";
  const noAddress = await check("example.org");
  assert.equal(noAddress.result, "allowed");
  assert.equal(noAddress.answers["Cloudflare Families"], "no-address");
  assert.deepEqual(noAddress.unavailable, []);
  cloudflareResult = undefined;
});

test("a public block wins over Control D approval and over unanswered requests", async () => {
  await local.set({settings: {endpoint: custom}});
  customResult = "allowed";
  publicResult = "unavailable";
  cloudflareResult = "pending";
  requests.length = 0;
  tab.url = getURL("checking.html") + "#https://slow.example.net/";
  let finished = false;
  const checking = send("first-visit-check", {}, tab.url).finally(() => { finished = true; });
  await setImmediate();
  assert.equal(new Set(requests).size, 5);
  assert.equal(finished, false);
  respondToPublic("blocked");
  assert.deepEqual(await checking, {});
  const {"verdict:1": verdict} = await session.get("verdict:1");
  assert.equal(verdict.state, "blocked");
  assert.equal(verdict.provider, "Cloudflare Families");
  assert.match(tab.url, /blocked\.html#/);

  cloudflareResult = "pending";
  customResult = "blocked";
  const blocked = await check("blocked.example.org");
  assert.equal(blocked.result, "blocked");
  assert.equal(blocked.provider, "Custom Control D");
  assert.equal(blocked.answers["Cloudflare Families"], "pending");
  respondToPublic("allowed");
  await setImmediate();
  customResult = "allowed";
  cloudflareResult = undefined;
});

test("partial approvals are revisited on recovery or expiry, and Retry uses all filters", async t => {
  await local.set({settings: {endpoint: custom}});
  customResult = "allowed";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const firstSite = "https://cached.example.net/";
  const secondSite = "https://expire.example.org/";
  assert.equal((await navigate(firstSite)).state, "partial");
  assert.equal((await navigate(secondSite)).state, "partial");
  assert.equal((await navigate(firstSite)).allCached, true);

  cloudflareResult = "allowed";
  assert.equal((await check("probe.example.net")).result, "allowed");
  assert.equal(hasApprovalRule(firstSite), false);
  cloudflareResult = "blocked";
  assert.equal((await navigate(firstSite)).state, "blocked");

  cloudflareResult = undefined;
  assert.equal((await navigate(secondSite)).state, "partial");
  now += 2 * 60_000;
  assert.equal((await navigate(secondSite)).allCached, true);
  now += 3 * 60_000;
  cloudflareResult = "blocked";
  assert.equal((await navigate(secondSite)).state, "blocked");

  cloudflareResult = "allowed";
  publicResult = "allowed";
  assert.equal((await check("other.example.org")).result, "allowed");
  const savedBlock = await navigate(secondSite);
  assert.equal(savedBlock.state, "blocked");
  assert.equal(savedBlock.allCached, true);

  publicResult = "unavailable";
  cloudflareResult = undefined;
  customResult = "unavailable";
  assert.equal((await navigate("https://retry.example.org/")).state, "unavailable");
  assert.match(tab.url, /blocked\.html#/);
  customResult = "allowed";
  requests.length = 0;
  assert.deepEqual(await send("retry", {}, tab.url), {});
  assert.equal(tab.url, "https://retry.example.org/");
  assert.equal(new Set(requests).size, 5);
});

test("Retry rechecks a changed Control D profile before reopening the tab", async () => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "unavailable";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  const target = "https://switch-profile.example.org/";
  assert.equal((await navigate(target)).state, "unavailable");
  const originalNotice = tab.url;

  customResult = "allowed";
  cloudflareResult = "pending";
  respondToPublic = undefined;
  const retry = send("retry", {}, originalNotice);
  await setImmediate();
  assert.equal(typeof respondToPublic, "function");
  await local.set({settings: {endpoint: replacement}});
  cloudflareResult = undefined;
  respondToPublic("allowed");

  assert.deepEqual(await retry, {});
  assert.match(tab.url, /blocked\.html#/);
  assert.notEqual(tab.url, originalNotice);
  const {"verdict:1": verdict} = await session.get("verdict:1");
  assert.equal(verdict.state, "blocked");
  assert.equal(verdict.provider, "Custom Control D");
});

test("Retry respects a site exception added while DNS checks are pending", async () => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "unavailable";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  const hostname = "new-exception.example.org";
  const target = `https://${hostname}/`;
  assert.equal((await navigate(target)).state, "unavailable");

  customResult = "allowed";
  cloudflareResult = "pending";
  respondToPublic = undefined;
  const retry = send("retry", {}, tab.url);
  await setImmediate();
  assert.equal(typeof respondToPublic, "function");
  assert.deepEqual(await send("save-exception", {hostname}), {});
  cloudflareResult = undefined;
  respondToPublic("blocked");

  assert.deepEqual(await retry, {});
  assert.equal(tab.url, target);
  const {"verdict:1": verdict} = await session.get("verdict:1");
  assert.equal(verdict.state, "exception");
});

test("an internal check error pauses the site and Retry can recover", async t => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "allowed";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  const get = local.get;
  let failNextPolicyRead = true;
  t.mock.method(local, "get", async keys => {
    if (failNextPolicyRead && Array.isArray(keys) && keys.includes("exceptions")) {
      failNextPolicyRead = false;
      throw new Error("Settings storage unavailable");
    }
    return get(keys);
  });

  const target = "https://check-error.example.org/";
  assert.equal((await navigate(target)).state, "check-error");
  assert.match(tab.url, /blocked\.html#/);
  assert.equal((await send("details", {}, tab.url)).result, "check-error");
  assert.deepEqual(await send("retry", {}, tab.url), {});
  assert.equal(tab.url, target);
});

test("upgrade caps saved approvals and first-visit checks reuse approvals for one hour per hostname", async t => {
  const hour = 60 * 60_000;
  const cachedAt = Date.now();
  let now = cachedAt + hour - 1;
  t.mock.method(Date, "now", () => now);
  const longApproval = {result: "allowed", checkedAt: cachedAt, until: cachedAt + 3 * 60 * 60_000};
  await session.set({allowedSiteDecisions: [
    ["saved-approval", longApproval],
    ["missing-time", {result: "allowed", until: longApproval.until}],
    ["saved-block", {result: "blocked", until: cachedAt + 24 * 60 * 60_000}]
  ]});
  const {checkSite} = await import("../allowed-cache.js?upgrade");
  const allowed = async () => ({result: "allowed", allCached: false});
  const saved = await checkSite("saved-approval", false, allowed);
  assert.equal(saved.allCached, true);
  assert.equal(saved.until, cachedAt + hour);
  assert.equal((await checkSite("missing-time", false, allowed)).allCached, false);
  assert.equal((await checkSite("saved-block", false, allowed)).result, "blocked");
  now++;
  assert.equal((await checkSite("saved-approval", false, allowed)).allCached, false);

  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "allowed";
  publicResult = "allowed";
  cloudflareResult = undefined;
  function openGate(target) {
    tab.url = getURL("checking.html") + "#" + target;
    return send("first-visit-check", {}, tab.url);
  }
  const freshUrl = "https://example.net/";
  assert.deepEqual(await openGate(freshUrl), {resume: freshUrl});
  const verdictKey = "verdict:" + tab.id;
  const fresh = (await session.get(verdictKey))[verdictKey];
  assert.equal(fresh.until, now + hour);
  assert.equal(hasApprovalRule(freshUrl), true);
  assert.equal(hasApprovalRule(freshUrl + "next"), true);
  assert.equal(hasApprovalRule("https://name:word@example.net/next"), true);
  assert.equal(hasApprovalRule("https://example.net@other.com/"), false);
  assert.equal(hasApprovalRule("https://other.com/@example.net/"), false);
  assert.equal(hasApprovalRule("https://sub.example.net/"), false);
  assert.equal(hasApprovalRule("https://example.net.other.com/"), false);
  chrome.webNavigation.onCommitted.emit({tabId: tab.id, frameId: 0, url: freshUrl, transitionQualifiers: []});
  await setImmediate();
  assert.equal(hasApprovalRule(freshUrl), true);
  now += 20 * 60_000;
  cloudflareResult = "blocked";
  requests.length = 0;
  assert.deepEqual(await openGate(freshUrl), {resume: freshUrl});
  const nextPage = freshUrl + "next";
  assert.deepEqual(await openGate(nextPage), {resume: nextPage});
  assert.equal((await session.get(verdictKey))[verdictKey].allCached, true);
  assert.deepEqual(requests, []);

  assert.deepEqual(await openGate("https://sub.example.net/"), {});
  assert.equal((await session.get(verdictKey))[verdictKey].state, "blocked");
  now = fresh.until;
  chrome.alarms.onAlarm.emit({name: approvalAlarm});
  await setImmediate();
  assert.equal(hasApprovalRule(nextPage), false);
  assert.deepEqual(await openGate(nextPage), {});
  assert.equal((await session.get(verdictKey))[verdictKey].state, "blocked");

  cloudflareResult = undefined;
  const anotherHost = "https://another.example.net/";
  assert.deepEqual(await openGate(anotherHost), {resume: anotherHost});
  assert.equal(hasApprovalRule(anotherHost), true);
  assert.deepEqual(await send("clear-allowed"), {});
  assert.equal(hasApprovalRule(anotherHost), false);
});

test("first-visit turns off, releases only broad access and can be re-enabled", async t => {
  dynamicRules = [{id: 1}];
  sessionRules = [{id: 2}];
  for (const origin of webOrigins) grants.add(origin);
  ruleLog.length = 0;
  assert.deepEqual(await setGate(false), {enabled: false, releasable: false});
  assert.deepEqual(ruleLog.filter((entry, i) => entry !== ruleLog[i - 1]), ["dynamic", "session", "permissions"]);
  assert.deepEqual([...grants], resolverOrigins);
  assert.match((await setGate(true)).error, /Allow website access/);
  for (const origin of webOrigins) grants.add(origin);
  assert.deepEqual(await setGate(true), {enabled: true, releasable: false});

  const remove = chrome.permissions.remove;
  t.mock.method(chrome.permissions, "remove", async () => false);
  assert.match((await setGate(false)).error, /couldn’t be released/);
  assert.deepEqual(gateState(await send("protection-status")), {enabled: false, releasable: true});
  t.mock.restoreAll();
  assert.equal(chrome.permissions.remove, remove);
  assert.deepEqual(gateState(await change("firstVisit", "release")), {enabled: false, releasable: false});
});

test("upgrade removes leftover access for an off gate and a pending resume cannot recreate a rule", async () => {
  dynamicRules = [];
  sessionRules = [{id: 2}];
  grants.add(webOrigins[1]);
  chrome.runtime.onInstalled.emit({reason: "update"});
  await setImmediate();
  assert.deepEqual([...grants], resolverOrigins);
  assert.deepEqual(sessionRules, []);

  for (const origin of webOrigins) grants.add(origin);
  await setGate(true);
  const {permitResume} = await import("../first-visit.js");
  const turnOff = setGate(false);
  await turnOff;
  await assert.rejects(permitResume(tab.id, "https://allowed.example.net/"), /protection is off/);
  assert.deepEqual(sessionRules, []);

  for (const origin of webOrigins) grants.add(origin);
  await setGate(true);
  chrome.runtime.onInstalled.emit({reason: "update"});
  await setImmediate();
  assert.deepEqual(gateState(await send("protection-status")), {enabled: true, releasable: false});
});

test("turning off first-visit restores resolver grants removed by the browser", async t => {
  for (const origin of webOrigins) grants.add(origin);
  await setGate(true);
  t.mock.method(chrome.permissions, "remove", async () => { grants.clear(); return true; });
  t.mock.timers.enable({apis: ["setTimeout"]});
  assert.deepEqual(await setGate(false), {enabled: false, releasable: false, reloading: true});
  assert.equal(reloaded, false);
  t.mock.timers.tick(200);
  assert.equal(reloaded, true);
  assert.deepEqual([...grants], resolverOrigins);
});

test("new and wider exceptions need manual approval after 24 hours", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const hostname = "exception.example.org";
  const newHostname = "new.example.org";
  await local.set({settings: {endpoint: custom}, exceptions: {[hostname]: {active: true, includeSubdomains: false}},
    pendingExceptions: {}, exceptionDelay: {enabled: false}});
  customResult = "blocked";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  assert.equal((await change("commitment", "enable")).commitment.enabled, true);

  const availableAt = now + day;
  assert.deepEqual(await send("save-exception", {hostname, includeSubdomains: true}), {availableAt});
  assert.deepEqual(await send("save-exception", {hostname: newHostname}), {availableAt});
  assert.match((await send("activate-exception", {hostname})).error, /not ready/);
  assert.equal((await navigate(`https://${hostname}/`)).state, "exception");
  assert.equal((await navigate(`https://child.${hostname}/`)).state, "blocked");
  assert.equal((await navigate(`https://${newHostname}/`)).state, "blocked");

  const {exceptionSettings} = await import("../exceptions.js?restarted");
  assert.equal((await exceptionSettings()).pendingExceptions[hostname].availableAt, availableAt);
  now = availableAt;
  assert.equal((await navigate(`https://child.${hostname}/`)).state, "blocked");
  assert.deepEqual(await send("activate-exception", {hostname}, getURL("settings.html"), "second-settings-tab"), {});
  assert.equal((await navigate(`https://child.${hostname}/`)).state, "exception");
  assert.deepEqual(await send("save-exception", {hostname, includeSubdomains: false}), {});
  assert.equal((await navigate(`https://child.${hostname}/`)).state, "blocked");
  assert.deepEqual(await send("remove-exception", {hostname}), {});
  assert.equal((await navigate(`https://${hostname}/`)).state, "blocked");
  assert.deepEqual(await send("cancel-exception", {hostname: newHostname}), {});
  assert.match((await send("activate-exception", {hostname: newHostname})).error, /not ready/);
});

test("turning off the delay takes 24 hours and settings lock covers exception changes", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  await local.set({exceptions: {}, pendingExceptions: {}, exceptionDelay: {enabled: true}});
  const hostname = "pending.example.net";
  const deadline = now + day;
  assert.deepEqual((await change("commitment", "request")).commitment, {enabled: true, pending: {availableAt: deadline}});
  assert.deepEqual((await change("commitment", "cancel")).commitment, {enabled: true, pending: null});
  await change("commitment", "request");
  now = deadline - 1;
  const exceptionDeadline = now + day;
  assert.deepEqual(await send("save-exception", {hostname}), {availableAt: exceptionDeadline});
  assert.match((await change("commitment", "confirm")).error, /in progress/);

  await local.set({settingsLock: {}});
  now = deadline;
  assert.match((await change("commitment", "confirm")).error, /Unlock/);
  assert.match((await send("activate-exception", {hostname})).error, /Unlock/);
  await local.remove("settingsLock");
  assert.equal((await change("commitment", "confirm")).commitment.enabled, false);
  assert.deepEqual(await send("save-exception", {hostname}), {availableAt: exceptionDeadline});
  assert.match((await send("activate-exception", {hostname})).error, /not ready/);
  assert.deepEqual(await send("save-exception", {hostname: "immediate.example.net"}), {});
  now = exceptionDeadline + day;
  assert.match((await send("activate-exception", {hostname})).error, /not ready/, "an unconfirmed request lapses");
});

test("any three public filters can be chosen and upgrades keep the filters that were on", async () => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "allowed";
  publicResult = "unavailable";
  cloudflareResult = undefined;
  assert.match((await send("set-dns-filters", {selection: ["cira", "adguard"]})).error, /at least three/);
  assert.match((await send("set-dns-filters", {selection: ["cira", "adguard", "adguard"]})).error, /at least three/);
  assert.match((await send("set-dns-filters", {selection: ["cira", "adguard", "https://example.com/dns-query"]})).error, /available/);
  for (const [saved, selection] of [
    [["cira"], ["controld", "cleanbrowsing", "cloudflare", "cira"]],
    [{ids: ["cira"]}, ["cleanbrowsing", "cloudflare", "cira"]],
    [{ids: ["controld", "dns4eu"]}, ["controld", "cleanbrowsing", "cloudflare", "dns4eu"]],
    [{filters: ["adguard", "cira", "dns4eu"]}, ["adguard", "cira", "dns4eu"]],
    [{filters: ["unknown"]}, ["controld", "cleanbrowsing", "cloudflare", "adguard"]]
  ]) {
    await local.set({extraDnsFilters: saved});
    assert.deepEqual((await send("filter-status")).selection, selection);
  }
  await local.remove("extraDnsFilters");
  assert.deepEqual((await send("filter-status")).selection, ["controld", "cleanbrowsing", "cloudflare", "adguard"]);
  await local.set({settingsLock: {}});
  assert.match((await send("set-dns-filters", {selection: ["adguard", "cira", "dns4eu"]})).error, /Unlock/);
  await local.remove("settingsLock");

  assert.deepEqual(await send("set-dns-filters", {selection: ["dns4eu", "cira", "adguard"]}),
    {selection: ["adguard", "cira", "dns4eu"], pending: null});
  requests.length = 0;
  const result = await check("selected.example.org");
  assert.equal(result.result, "allowed");
  assert.equal(result.provider, "Custom Control D");
  assert.deepEqual(new Set(requests),
    new Set(["dns.controld.com", "family.adguard-dns.com", "family.canadianshield.cira.ca", "child.joindns4.eu"]));
});

test("setup saves the chosen filters, reports when none answer and respects the lock", async () => {
  const setup = getURL("setup.html");
  await local.set({settings: {}});
  publicResult = "unavailable";
  cloudflareResult = undefined;
  const selection = ["familyshield", "cira", "dns4eu"];
  assert.match((await send("set-dns-filters", {selection: ["cira"]}, setup)).error, /at least three/);
  assert.deepEqual((await send("set-dns-filters", {selection}, setup)).selection, selection);
  assert.deepEqual(await send("test-filters", {}, setup), {answered: false});
  providerReplies.set("child.joindns4.eu", {1: "allowed"});
  assert.deepEqual(await send("test-filters", {}, setup), {answered: true});
  providerReplies.clear();
  await local.set({settingsLock: {}});
  assert.equal((await send("filter-status", {}, setup)).locked, true);
  assert.match((await send("set-dns-filters", {selection: ["controld", ...selection]}, setup)).error, /Unlock/);
  await local.remove("settingsLock");
  await local.set({exceptionDelay: {enabled: true}});
  const swapped = await send("set-dns-filters", {selection: ["controld", "cira", "dns4eu"]}, setup);
  assert.deepEqual(swapped.selection, ["controld", ...selection]);
  assert.deepEqual(swapped.pending.remove, ["familyshield"]);
  await local.set({exceptionDelay: {enabled: false}, pendingChanges: {}});
});

test("provider-specific block replies stop the visit even when Control D allows it", async () => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "allowed";
  publicResult = "allowed";
  cloudflareResult = undefined;
  assert.deepEqual(await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "dns4eu", "familyshield", "cira"]}),
    {selection: ["cleanbrowsing", "cloudflare", "familyshield", "cira", "dns4eu"], pending: null});
  const fixtures = [
    ["familyshield.opendns.com", "Cisco OpenDNS FamilyShield", {1: [146, 112, 61, 106]}],
    ["familyshield.opendns.com", "Cisco OpenDNS FamilyShield", {1: "no-address", 28: [...Array(10).fill(0), 255, 255, 146, 112, 61, 106]}],
    ["family.canadianshield.cira.ca", "CIRA Canadian Shield Family", {1: [75, 2, 78, 236]}],
    ["child.joindns4.eu", "DNS4EU Child Protection", {1: [51, 15, 69, 11]}],
    ["child.joindns4.eu", "DNS4EU Child Protection",
      {1: "no-address", 28: [32, 1, 11, 200, 22, 64, 63, 253, 220, 0, 0, 255, 254, 74, 62, 201]}]
  ];
  try {
    for (const [host, provider, reply] of fixtures) {
      providerReplies.set(host, reply);
      const result = await check("provider-block.example.org");
      assert.equal(result.result, "blocked");
      assert.equal(result.provider, provider);
      providerReplies.delete(host);
    }
    providerReplies.set("family.canadianshield.cira.ca", {1: "nxdomain"});
    assert.equal((await check("missing-name.example.org")).result, "nxdomain");
    providerReplies.clear();
    providerReplies.set("dns.controld.com", {1: [146, 112, 61, 106]});
    const result = await check("scoped-marker.example.org");
    assert.equal(result.result, "allowed");
    assert.equal(Object.keys(result.answers).length, 6);
  } finally {
    providerReplies.clear();
  }
});

test("a provider change replaces cached decisions and is honored during pending navigation", async () => {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  customResult = "allowed";
  publicResult = "allowed";
  cloudflareResult = undefined;
  await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "adguard"]});
  const target = "https://new-filter-cache.example.org/";
  assert.equal((await navigate(target)).state, "ok");
  assert.equal((await navigate(target)).allCached, true);
  for (const origin of webOrigins) grants.add(origin);
  assert.equal((await setGate(true)).enabled, true);
  assert.equal(hasApprovalRule(target), true);

  try {
    providerReplies.set("family.canadianshield.cira.ca", {1: "blocked"});
    await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "cira"]});
    assert.equal(hasApprovalRule(target), false);
    const verdict = await navigate(target);
    assert.equal(verdict.state, "blocked");
    assert.equal(verdict.provider, "CIRA Canadian Shield Family");

    await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "adguard"]});
    cloudflareResult = "pending";
    respondToPublic = undefined;
    const pending = navigate("https://pending-filter-change.example.org/");
    await setImmediate();
    assert.equal(typeof respondToPublic, "function");
    await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "cira"]});
    cloudflareResult = undefined;
    respondToPublic("allowed");
    assert.equal((await pending).provider, "CIRA Canadian Shield Family");
  } finally {
    providerReplies.clear();
    cloudflareResult = undefined;
  }
});

test("personal profile addresses are limited to documented HTTPS hosts and formats", () => {
  assert.equal(endpointUrl("profile-id"), "https://dns.controld.com/profile-id");
  assert.equal(endpointUrl("abc123", "nextdns"), "https://dns.nextdns.io/abc123");
  assert.equal(endpointUrl("https://dns.nextdns.io/abc123/Sample%20Device/"), "https://dns.nextdns.io/abc123/Sample%20Device");
  assert.equal(endpointUrl("https://fixture-token.doh.safedns.com/", "safedns"), "https://fixture-token.doh.safedns.com");
  assert.equal(endpointUrl("https://doh.safedns.com/"), "https://doh.safedns.com");
  for (const [address, provider] of [
    ["https://dns.nextdns.io.evil.example/abc123", "nextdns"],
    ["http://dns.nextdns.io/abc123", "nextdns"],
    ["https://dns.nextdns.io/", "nextdns"],
    ["https://dns.nextdns.io/abc123?foo=bar", "nextdns"],
    ["https://dns.nextdns.io:444/abc123", "nextdns"],
    ["https://doh.safedns.com@evil.example/", "safedns"],
    ["https://a.b.doh.safedns.com/", "safedns"],
    ["https://doh.safedns.com/path", "safedns"],
    ["https://dns.controld.com/profile-id", "nextdns"]
  ]) assert.throws(() => endpointUrl(address, provider));
});

test("NextDNS and SafeDNS participate in the decision as required personal profiles", async () => {
  await local.remove("extraDnsFilters");
  try {
    for (const [id, hostname, address, block, result] of [
      ["nextdns", "dns.nextdns.io", "abc123", {1: "blocked"}, "blocked"],
      ["safedns", "fixture-token.doh.safedns.com", "https://fixture-token.doh.safedns.com/", {1: "nxdomain"}, "nxdomain"]
    ]) {
      await local.remove("settings");
      publicResult = "unavailable";
      providerReplies.set(hostname, {1: "allowed"});
      requests.length = 0;
      const profile = await send("setup-profile", {provider: id, endpoint: address, name: "Fixture"});
      assert.equal(profile.activeProvider, id);
      assert.deepEqual(requests, [hostname]);
      assert.equal(Object.hasOwn(profile, "endpoint"), false);
      const approved = await check("provider-approval.example.org");
      assert.equal(approved.result, "allowed");
      assert.equal(approved.unavailable.length, 3 + 1);

      publicResult = "allowed";
      providerReplies.set(hostname, block);
      const stopped = await check("provider-stops.example.org");
      assert.equal(stopped.result, result);
      assert.equal(stopped.provider, approved.provider);

      cloudflareResult = "blocked";
      providerReplies.set(hostname, {1: "allowed"});
      const publicBlock = await check("public-stops.example.org");
      assert.equal(publicBlock.result, "blocked");
      assert.equal(publicBlock.provider, "Cloudflare Families");
      cloudflareResult = undefined;

      providerReplies.set(hostname, {1: "unavailable"});
      assert.equal((await check("private-offline.example.org")).result, "unavailable");
      providerReplies.delete(hostname);
    }
    providerReplies.set("fixture-token.doh.safedns.com", {1: "no-address", 28: "no-address"});
    assert.equal((await check("safedns-empty.example.org")).result, "unavailable");
  } finally {
    cloudflareResult = undefined;
    providerReplies.clear();
  }
});

test("a saved Control D profile can switch providers after the existing wait", async t => {
  await local.set({settings: {endpoint: custom, name: "Legacy profile"}});
  const clock = t.mock.method(Date, "now", () => 1_000);
  providerReplies.set("dns.nextdns.io", {1: "allowed"});
  try {
    assert.equal((await send("profile-status")).activeProvider, "controld");
    const scheduled = await send("schedule-change", {provider: "nextdns", endpoint: "abc123"});
    assert.equal(scheduled.activeProvider, "controld");
    assert.equal(scheduled.pendingProvider, "nextdns");
    assert.match((await send("activate-change")).error, /not ready/);
    clock.mock.mockImplementation(() => scheduled.availableAt);
    const switched = await send("activate-change");
    assert.equal(switched.activeProvider, "nextdns");
    assert.equal(switched.pendingProvider, null);
  } finally {
    providerReplies.clear();
  }
});

// Chromium drops tab badge values when a page commits.
async function commit(url) {
  Object.assign(badge, {text: "", title: "", color: undefined});
  chrome.webNavigation.onCommitted.emit({tabId: tab.id, frameId: 0, url, transitionQualifiers: []});
  await setImmediate();
}

async function useFilters(result) {
  await local.set({settings: {endpoint: custom}, exceptions: {}});
  await send("clear-allowed");
  customResult = "allowed";
  publicResult = result;
  cloudflareResult = undefined;
}

test("the badge survives a page or notice that commits after its check", async () => {
  await useFilters("allowed");
  const target = "https://badge.example.org/";
  await navigate(target);
  await commit(target);
  assert.equal(badge.text, "OK");
  assert.match(badge.title, /Site allowed/);
  const positive = badge.color;
  await commit("https://unrelated.example.org/");
  assert.equal(badge.text, "");

  cloudflareResult = "blocked";
  await navigate("https://badge-blocked.example.org/");
  await commit(tab.url);
  assert.equal(badge.text, "NO");
  assert.notEqual(badge.color, positive);
});

test("hostnames with underscores or edge hyphens are checked", async () => {
  await useFilters("blocked");
  for (const hostname of ["my_site.example.org", "-site-.example.org"]) {
    assert.equal((await navigate(`https://${hostname}/`)).state, "blocked");
  }
  assert.deepEqual(await send("save-exception", {hostname: "my_site.example.org"}), {});
  assert.equal((await navigate("https://my_site.example.org/")).state, "exception");
  assert.match((await send("check-domain", {domain: "https://192.0.2.1/"})).error, /public website/);
});

test("an upgrade replaces the saved first-visit rule", async () => {
  for (const origin of webOrigins) grants.add(origin);
  dynamicRules = [{id: 1, condition: {regexFilter: "outdated"}}];
  chrome.runtime.onInstalled.emit({reason: "update"});
  await setImmediate();
  assert.equal(dynamicRules.length, 1);
  const gate = new RegExp(dynamicRules[0].condition.regexFilter);
  assert.match("https://my_site.example.org/", gate);
  // A user name in the address must not lead around the check.
  assert.match("https://name:word@example.org/", gate);
  assert.match("https://name@example.org:8443/", gate);
  assert.doesNotMatch("https://localhost/@example.org/", gate);
});

test("private tabs go blank when stopped and resume without the checking page", async () => {
  await useFilters("allowed");
  tab.incognito = true;
  try {
    const target = "https://private.example.org/#part";
    async function failGate(url) {
      tab.url = url;
      onBeforeNavigate.emit({url, tabId: tab.id, frameId: 0});
      tab.url = getURL("checking.html") + "#" + url.split("#")[0];
      chrome.webNavigation.onErrorOccurred.emit({tabId: tab.id, frameId: 0, url: tab.url});
      for (let i = 0; i < 10; i++) await setImmediate();
    }
    await failGate(target);
    assert.equal(tab.url, target);
    const resume = sessionRules.find(rule => rule.priority === 2);
    assert.deepEqual(resume.condition.tabIds, [tab.id]);
    assert.equal(Object.hasOwn(resume.condition, "initiatorDomains"), false);

    cloudflareResult = "blocked";
    await failGate("https://private-blocked.example.org/");
    assert.equal(tab.url, "about:blank#site-stopped");
    await commit(tab.url);
    assert.equal(badge.text, "NO");
    const status = await send("tab-status", {}, getURL("popup.html"));
    assert.equal(status.verdict.state, "blocked");
    assert.equal(status.onNotice, true);
    assert.equal(status.retryToken, null);
  } finally {
    delete tab.incognito;
  }
});

test("the popup can check a tab that was open before the extension started", async () => {
  await useFilters("blocked");
  tab.url = "https://already-open.example.org/";
  await session.remove("verdict:" + tab.id);
  const popup = getURL("popup.html");
  assert.deepEqual((await send("tab-status", {}, popup)).verdict, {state: "unchecked", hostname: "already-open.example.org"});
  assert.deepEqual(await send("check-tab", {}, popup), {});
  assert.match(tab.url, /blocked\.html#/);
  assert.match((await send("check-tab", {}, popup)).error, /no website/);
});

test("saved approvals keep recently used sites and their browser rules", async () => {
  await useFilters("allowed");
  const {approvalLimit} = await import("../first-visit.js");
  for (let i = 0; i < approvalLimit; i++) await check(`site-${i}.example.org`);
  await navigate("https://site-0.example.org/");
  const before = new Map(sessionRules.map(rule => [rule.id, rule]));
  await check("one-more.example.org");
  assert.equal(hasApprovalRule("https://site-0.example.org/"), true);
  assert.equal(hasApprovalRule("https://site-1.example.org/"), false);
  assert.equal(hasApprovalRule("https://one-more.example.org/"), true);
  assert.equal(sessionRules.filter(rule => before.get(rule.id) !== rule).length, 1);
});

test("an AdGuard redirect to its block page stops the visit", async () => {
  await useFilters("allowed");
  await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "adguard"]});
  const wireName = name => [...name.split(".").flatMap(label => [label.length, ...Buffer.from(label)]), 0];
  const compressed = [12, ...Buffer.from("family-block"), 0xc0, 18]; // Points at dns.adguard.com in the question.
  try {
    for (const [hostname, cname, result] of [
      ["adult.example.org", wireName("family-block.dns.adguard.com"), "blocked"],
      ["unsafe.example.org", wireName("standard-block.dns.adguard.com"), "blocked"],
      ["probe.dns.adguard.com", compressed, "blocked"],
      ["alias.example.org", wireName("cdn.example.net"), "allowed"]
    ]) {
      providerReplies.set("family.adguard-dns.com", {1: {cname}});
      const decision = await check(hostname);
      assert.equal(decision.result, result, hostname);
      if (result === "blocked") assert.equal(decision.provider, "AdGuard Family");
    }
    providerReplies.clear();
    providerReplies.set("doh.cleanbrowsing.org", {1: {cname: wireName("family-block.dns.adguard.com")}});
    assert.equal((await check("other-provider.example.org")).result, "allowed");
  } finally {
    providerReplies.clear();
  }
});

test("an optional protection waits 24 hours to turn off and an unused request lapses", async t => {
  await local.set({pendingChanges: {}, protections: {}});
  for (const origin of webOrigins) grants.delete(origin);
  assert.match((await change("strictSearch", "enable")).error, /Allow website access/);
  for (const origin of webOrigins) grants.add(origin);
  assert.equal((await change("strictSearch", "enable")).strictSearch.enabled, true);
  assert.deepEqual([...enabledRulesets], ["strict-search"]);
  assert.match((await change("strictSearch", "confirm")).error, /no current request/);

  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const {strictSearch} = await change("strictSearch", "request");
  assert.equal(strictSearch.pending.availableAt, now + day);
  now += day - 1;
  assert.equal((await change("strictSearch", "request")).strictSearch.pending.availableAt, strictSearch.pending.availableAt);
  assert.match((await change("strictSearch", "confirm")).error, /still in progress/);
  now += day + 1;
  assert.match((await change("strictSearch", "confirm")).error, /no current request/);
  assert.deepEqual([...enabledRulesets], ["strict-search"]);

  // Turning off first-visit protection keeps the access that strict search still uses.
  await setGate(true);
  await setGate(false);
  assert.equal(webOrigins.every(origin => grants.has(origin)), true);
  // An extension update resets rulesets in the browser.
  enabledRulesets.clear();
  chrome.runtime.onInstalled.emit({reason: "update"});
  await setImmediate();
  assert.deepEqual([...enabledRulesets], ["strict-search"]);

  assert.equal((await turnOff("strictSearch")).strictSearch.enabled, false);
  assert.deepEqual([...enabledRulesets], []);
  assert.equal(webOrigins.some(origin => grants.has(origin)), false);
});

test("Commitment mode delays turning off a filter or the password, but not adding a filter", async () => {
  await local.set({pendingChanges: {}, extraDnsFilters: {ids: ["adguard"]}});
  await change("commitment", "enable");
  const swapped = await send("set-dns-filters", {selection: ["cleanbrowsing", "cloudflare", "cira"]});
  assert.deepEqual(swapped.selection, ["cleanbrowsing", "cloudflare", "adguard", "cira"]);
  assert.deepEqual(swapped.pending.remove, ["adguard"]);
  assert.match((await send("confirm-filters")).error, /still in progress/);
  await endWait("filters");
  assert.deepEqual(await send("confirm-filters"), {selection: ["cleanbrowsing", "cloudflare", "cira"], pending: null});

  await send("enable-lock", {password: "long password"});
  assert.match((await send("disable-lock")).error, /Unlock/);
  await send("unlock", {password: "long password"});
  assert.equal(Number.isFinite((await send("disable-lock")).availableAt), true);
  assert.equal((await send("lock-status")).enabled, true);
  await endWait("settingsLock");
  assert.deepEqual(await send("disable-lock"), {});
  assert.equal((await send("lock-status")).enabled, false);
  await local.set({exceptionDelay: {enabled: false}});
});

test("the block list covers subdomains, wins over exceptions and drops saved approvals", async () => {
  await useFilters("allowed");
  for (const origin of webOrigins) grants.add(origin);
  await setGate(true);
  assert.equal((await navigate("https://www.trigger.example/")).state, "ok");
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.equal(hasApprovalRule("https://www.trigger.example/"), true);
  await send("save-exception", {hostname: "www.trigger.example"});
  const {sites} = await send("change-block-list", {action: "add", hostname: "www.trigger.example"});
  assert.deepEqual(sites, [{host: "trigger.example", pending: null}]);
  assert.equal(hasApprovalRule("https://www.trigger.example/"), false);
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.match(tab.url, /blocked\.html#/);
  requests.length = 0;
  const verdict = await navigate("https://deep.www.trigger.example/");
  assert.equal(verdict.state, "blocked");
  assert.equal(verdict.provider, "Your block list");
  assert.deepEqual(requests, []);
  assert.equal((await navigate("https://nottrigger.example/")).state, "ok");

  await send("change-block-list", {action: "request", hostname: "trigger.example"});
  assert.match((await send("change-block-list", {action: "confirm", hostname: "trigger.example"})).error, /still in progress/);
  await endWait("block:trigger.example");
  assert.deepEqual((await send("change-block-list", {action: "confirm", hostname: "trigger.example"})).sites, []);
  await send("remove-exception", {hostname: "www.trigger.example"});
});

test("a blocked embedded page is emptied and refused afterwards", async t => {
  await useFilters("blocked");
  const load = async (frameId, url) => {
    frames.set(frameId, {url});
    chrome.webNavigation.onCommitted.emit({tabId: tab.id, frameId, url, transitionQualifiers: []});
    for (let i = 0; i < 10; i++) await setImmediate();
  };
  const blockedHosts = () => sessionRules.filter(({action}) => action.type === "block").flatMap(({condition}) => condition.requestDomains);
  await load(5, "https://player.example.net/video");
  assert.deepEqual(emptiedFrames, []);
  for (const origin of webOrigins) grants.add(origin);
  await setGate(true);
  await change("embeds", "enable");
  await load(5, "https://player.example.net/video");
  assert.deepEqual(emptiedFrames, [5]);
  assert.deepEqual(blockedHosts(), ["player.example.net"]);
  await setGate(false);
  assert.deepEqual(blockedHosts(), ["player.example.net"]);

  await send("save-exception", {hostname: "player.example.net"});
  assert.deepEqual(blockedHosts(), []);
  await load(5, "https://player.example.net/video");
  assert.deepEqual(emptiedFrames, [5]);
  await send("remove-exception", {hostname: "player.example.net"});
  publicResult = "unavailable";
  await load(6, "https://unverified.example.net/");
  assert.deepEqual(emptiedFrames, [5]);

  // Once a saved block expires, a site the filters now allow loses its browser rule too.
  publicResult = "blocked";
  await load(7, "https://changed.example.net/");
  assert.ok(blockedHosts().includes("changed.example.net"));
  const later = Date.now() + 25 * 60 * 60_000;
  const clock = t.mock.method(Date, "now", () => later);
  publicResult = "allowed";
  await load(7, "https://changed.example.net/");
  assert.ok(!blockedHosts().includes("changed.example.net"));
  clock.mock.restore();
  await turnOff("embeds");
  assert.deepEqual(blockedHosts(), []);
});

test("block page settings accept only usable links", async () => {
  const saved = await send("save-block-page", {settings: {message: " Call Sam. ", destination: "example.com", contact: "+44 20 7946 0000", contactName: "Sam", pause: false}});
  assert.deepEqual(saved, {message: "Call Sam.", destination: "https://example.com/", contact: "+44 20 7946 0000", contactName: "Sam", pause: false});
  const {contactLink} = await import("../block-page.js");
  assert.equal(contactLink("+44 20 7946 0000"), "tel:+442079460000");
  assert.equal(contactLink("sam@example.com"), "mailto:sam@example.com");
  assert.equal(contactLink("example.org/help"), "https://example.org/help");
  assert.equal(contactLink("javascript:alert(1)"), null);
  assert.match((await send("save-block-page", {settings: {destination: "chrome://settings"}})).error, /website address/);
});

test("only a filter that usually answers marks an allowed site as incomplete", async t => {
  let now = Date.now() + 400 * day;
  t.mock.method(Date, "now", () => now);
  await useFilters("unavailable");
  await local.set({settings: {}, extraDnsFilters: {ids: ["controld", "adguard"]}});
  providerReplies.set("freedns.controld.com", {1: "allowed"});
  try {
    const usual = await navigate("https://usual.example.org/");
    assert.equal(usual.state, "ok");
    assert.equal(usual.unavailable.length, 3);
    cloudflareResult = "allowed";
    assert.equal((await navigate("https://recovered.example.org/")).state, "ok");
    cloudflareResult = undefined;
    const lost = await navigate("https://lost.example.org/");
    assert.equal(lost.state, "partial");
    assert.deepEqual(lost.missing, ["Cloudflare Families"]);
    now += 8 * day;
    assert.equal((await navigate("https://later.example.org/")).state, "ok");
  } finally {
    providerReplies.clear();
  }
});

test("a profile switch nobody confirms lapses", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  await local.set({settings: {endpoint: custom, name: "Home", pending: {endpoint: replacement, name: "Next", availableAt: now}}});
  assert.equal((await send("profile-status")).availableAt, now);
  now += day;
  assert.equal((await send("profile-status")).availableAt, null);
  assert.match((await send("activate-change")).error, /not ready/);
});

test("the popup blocks the current site and setup turns on protections, unless settings are locked", async () => {
  await useFilters("allowed");
  for (const origin of webOrigins) grants.add(origin);
  const popup = getURL("popup.html");
  const setup = getURL("setup.html");
  await navigate("https://www.popup-block.example/");
  assert.equal((await send("tab-status", {}, popup)).blockHost, "popup-block.example");
  assert.equal((await send("tab-status", {}, popup)).protections.strictSearch.enabled, false);
  await local.set({settingsLock: {}});
  assert.equal((await send("tab-status", {}, popup)).blockHost, null);
  assert.match((await send("block-tab", {hostname: "popup-block.example"}, popup)).error, /Unlock/);
  assert.match((await send("turn-on-protections", {names: ["strictSearch"]}, setup)).error, /Unlock/);
  await local.remove("settingsLock");
  assert.match((await send("block-tab", {hostname: "other.example"}, popup)).error, /moved on/);
  assert.deepEqual(await send("block-tab", {hostname: "popup-block.example"}, popup), {});
  for (let i = 0; i < 5; i++) await setImmediate();
  assert.match(tab.url, /blocked\.html#/);
  const status = await send("turn-on-protections", {names: ["strictSearch"]}, setup);
  assert.equal(status.strictSearch.enabled, true);
  assert.equal(status.youtube.enabled, false);
  await turnOff("strictSearch");
  assert.equal((await send("filter-status", {}, getURL("settings.html") + "#/filters")).pending, null);
});

test("a download or an empty reply keeps the result of the page that stays open", async () => {
  await useFilters("allowed");
  const page = "https://stays.example.net/";
  const abort = async url => {
    chrome.webNavigation.onErrorOccurred.emit({tabId: tab.id, frameId: 0, url, error: "net::ERR_ABORTED"});
    for (let i = 0; i < 5; i++) await setImmediate();
    return (await session.get("verdict:1"))["verdict:1"];
  };
  await navigate(page);
  chrome.webNavigation.onCommitted.emit({tabId: tab.id, frameId: 0, url: page, transitionQualifiers: []});
  tab.pendingUrl = "https://files.example.org/a.zip";
  onBeforeNavigate.emit({url: tab.pendingUrl, tabId: tab.id, frameId: 0});
  for (let i = 0; i < 5; i++) await setImmediate();
  // While another page is still loading, its own result stands.
  assert.equal((await abort(tab.pendingUrl)).hostname, "files.example.org");
  const url = tab.pendingUrl;
  delete tab.pendingUrl;
  badge.text = "";
  assert.equal((await abort(url)).hostname, "stays.example.net");
  assert.equal(badge.text, "OK");
});

test("a slow site check does not hold up settings, and only listed pages get replies", async () => {
  await useFilters("allowed");
  cloudflareResult = "pending";
  let finished = false;
  const checking = send("check-domain", {domain: "https://slow-check.example.net"}).then(() => { finished = true; });
  await setImmediate();
  assert.ok((await send("protection-status")).firstVisit);
  assert.equal(finished, false);
  respondToPublic("allowed");
  await checking;
  cloudflareResult = undefined;

  const reply = (sender, type) => onMessage.emit({type}, sender, () => assert.fail("No reply expected"));
  const settingsUrl = getURL("settings.html");
  assert.equal(reply({url: "https://example.com/", tab, frameId: 0, documentId: "x"}, "protection-status"), undefined);
  assert.equal(reply({url: settingsUrl, tab, frameId: 3, documentId: "x"}, "protection-status"), undefined);
  assert.equal(reply({url: getURL("checking.html") + "#https://example.com/", tab, frameId: 3}, "first-visit-check"), undefined);
  assert.equal(reply({url: getURL("checking.html") + "#https://example.com/", tab, frameId: 0}, "clear-allowed"), undefined);
  for (const page of ["popup.html", "setup.html"]) {
    assert.match((await send("clear-allowed", {}, getURL(page))).error, /Unknown request/);
  }
  assert.equal(localAccess, "TRUSTED_CONTEXTS");
});
