import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";

const rules = JSON.parse(readFileSync(new URL("../rules-strict-search.json", import.meta.url), "utf8"));

// Follows redirects like Chromium: only the highest-priority match applies, and
// a redirect to the same address is ignored.
function finalUrl(start) {
  let url = new URL(start).href;
  for (let step = 0; step < 5; step++) {
    const [rule] = rules
      .filter(({condition}) => new RegExp(condition.regexFilter, condition.isUrlFilterCaseSensitive ? "" : "i").test(url))
      .sort((a, b) => b.priority - a.priority);
    if (!rule) return url;
    const {regexSubstitution, transform} = rule.action.redirect;
    if (regexSubstitution) {
      assert.equal(regexSubstitution, "\\0");
      return url;
    }
    const next = new URL(url);
    if (transform.host) next.host = transform.host;
    if (transform.queryTransform) {
      const {removeParams, addOrReplaceParams} = transform.queryTransform;
      const parts = next.search.slice(1).split("&").filter(part => part && !removeParams.includes(part.split("=")[0]));
      next.search = [...parts, ...addOrReplaceParams.map(({key, value}) => `${key}=${value}`)].join("&");
    }
    if (next.href === url) return url;
    url = next.href;
  }
  assert.fail(`Redirect loop from ${start}`);
}

const google = "https://www.google.com/search?";

test("strict search leaves searches that are already strict untouched", () => {
  for (const url of [
    // Google reloads its results page with an extra parameter at the end.
    google + "q=a&safe=active&sei=x",
    // Browser policies and Family Link put these last on every request.
    google + "q=a&safe=active&ssui=on",
    // Other extensions use the other values Google treats as strict.
    ...["high", "on", "strict", "vss"].map(value => google + `safe=${value}&q=a%20b&c`),
    // Some extensions add their own setting after ours instead of replacing it.
    google + "q=a&safe=active&safe=strict",
    google + "q=a&safe=active&sca=x&safe=strict#top",
    "https://www.bing.com/search?q=a&adlt=strict&adlt=strict",
    "https://search.yahoo.com/search?p=a&vm=r&vm=r",
    "https://html.duckduckgo.com/html/?q=a&kp=1&kp=1",
    "https://www.bing.com/search?adlt=strict&q=a",
    "https://uk.search.yahoo.com/search?vm=r&p=a",
    "https://html.duckduckgo.com/html/?kp=1&q=a",
    "https://safe.duckduckgo.com/?q=a",
    "https://safe.search.brave.com/search?q=a"
  ]) assert.equal(finalUrl(url), url);
});

test("strict search replaces missing, weaker and conflicting settings", () => {
  for (const [from, to] of [
    [google + "q=a", google + "q=a&safe=active"],
    [google + "q=safe=active", google + "q=safe=active&safe=active"],
    [google + "safe=off&q=a", google + "q=a&safe=active"],
    [google + "q=a&safe=activex", google + "q=a&safe=active"],
    [google + "q=a&SAFE=strict", google + "q=a&SAFE=strict&safe=active"],
    [google + "q=a&safe=active&safe=off", google + "q=a&safe=active"],
    [google + "q=a&safe=active&safe=strict&safe=off", google + "q=a&safe=active"],
    ["https://www.bing.com/search?adlt=off&q=a&adlt=strict", "https://www.bing.com/search?q=a&adlt=strict"],
    ["https://www.bing.com/search?adlt=off&q=a&adlt=strict&adlt=strict", "https://www.bing.com/search?q=a&adlt=strict"],
    [google + "q=a#?safe=active", google + "q=a&safe=active#?safe=active"],
    ["https://www.bing.com/search?q=a&safe=active&adlt=off", "https://www.bing.com/search?q=a&safe=active&adlt=strict"],
    ["https://www.bing.com/Search?adlt=strict&q=a&adlt=off", "https://www.bing.com/Search?q=a&adlt=strict"],
    ["https://search.yahoo.com/search?p=a&vm=p", "https://search.yahoo.com/search?p=a&vm=r"],
    ["https://lite.duckduckgo.com/lite/?kp=1&kp=-2", "https://lite.duckduckgo.com/lite/?kp=1"],
    ["https://duckduckgo.com/?q=a", "https://safe.duckduckgo.com/?q=a"],
    // A user name in the address must not lead around the rules.
    ["https://name:word@www.google.com/search?q=a", "https://name:word@www.google.com/search?q=a&safe=active"],
    ["https://bing.@www.google.com/search?adlt=strict&q=a", "https://bing.@www.google.com/search?adlt=strict&q=a&safe=active"],
    ["https://name@duckduckgo.com/?q=a", "https://name@safe.duckduckgo.com/?q=a"]
  ]) assert.equal(finalUrl(from), to);
});

test("strict search settles when another extension keeps adding its own setting", () => {
  let url = finalUrl(google + "q=a&sca=x");
  let loads = 1;
  while (!url.includes("safe=strict")) {
    url = finalUrl(url + "&safe=strict");
    assert.ok(++loads <= 2, "The page keeps reloading");
  }
});
