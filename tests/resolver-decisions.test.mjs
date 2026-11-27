import assert from "node:assert/strict";
import {setImmediate} from "node:timers/promises";
import {test} from "node:test";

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
const session = storage();
const tab = {id: 1};
const getURL = path => `chrome-extension://test/${path}`;
const onMessage = event();
const onBeforeNavigate = event();
globalThis.chrome = {
  storage: {local, session},
  runtime: {id: "test", getURL, onMessage, onInstalled: event()},
  action: {async setBadgeText() {}, async setTitle() {}},
  permissions: {async contains() { return true; }},
  declarativeNetRequest: {
    async getDynamicRules() { return [{id: 1}]; },
    async updateSessionRules() {}
  },
  notifications: {async create() {}},
  webNavigation: {onBeforeNavigate, onCommitted: event()},
  tabs: {
    onRemoved: event(),
    async get() { return {...tab}; },
    async update(id, {url}) { tab.url = url; }
  }
};

const custom = "https://dns.controld.com/abcd1234/browser";
const requests = [];
let customResult = "allowed";
let publicResult = "unavailable";
let cloudflareResult;
let respondToPublic;
globalThis.fetch = async (input, {signal}) => {
  const url = new URL(input);
  requests.push(url.hostname);
  const isCustom = url.hostname === "dns.controld.com";
  const isCloudflare = url.hostname === "family.cloudflare-dns.com";
  let result = isCustom ? customResult : (isCloudflare ? cloudflareResult ?? publicResult : publicResult);
  if (result === "unavailable") throw new TypeError("Failed to fetch");
  if (result === "timeout") await new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), {once: true});
  });
  if (result === "pending") result = await new Promise(resolve => { respondToPublic = resolve; });

  const query = Buffer.from(url.searchParams.get("dns"), "base64url");
  const question = query.subarray(12, query.length - 11);
  const noAddress = result === "no-address";
  const header = Buffer.from([0, 0, 0x81, 0x80, 0, 1, 0, noAddress ? 0 : 1, 0, 0, 0, 0]);
  const address = result === "blocked" ? [0, 0, 0, 0] : [192, 0, 2, 1];
  const answer = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...address]);
  const packet = Buffer.concat(noAddress ? [header, question] : [header, question, answer]);
  return new Response(packet, {headers: {"content-type": "application/dns-message"}});
};

await import("../background.js");

function send(type, values = {}, url = getURL("settings.html")) {
  const sender = {url, tab: {id: tab.id, url}, frameId: 0, documentId: "settings"};
  return new Promise(resolve => {
    assert.equal(onMessage.emit({type, ...values}, sender, resolve), true);
  });
}

function check(domain) {
  return send("check-domain", {domain: `https://${domain}`});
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
  assert.equal(mixed.until - mixed.checkedAt, 60_000);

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
  cloudflareResult = "blocked";
  assert.equal((await navigate(firstSite)).state, "blocked");

  cloudflareResult = undefined;
  assert.equal((await navigate(secondSite)).state, "partial");
  now += 60_001;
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
