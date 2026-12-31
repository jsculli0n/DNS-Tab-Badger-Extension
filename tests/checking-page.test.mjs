import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {setImmediate} from "node:timers/promises";
import {test} from "node:test";

test("the checking screen stays hidden for fast approvals and shows slow checks and errors", async t => {
  const html = readFileSync(new URL("../checking.html", import.meta.url), "utf8");
  assert.match(html, /<main\b[^>]*id="checking-page"[^>]*\bhidden\b/);
  t.mock.timers.enable({apis: ["setTimeout"]});

  const elements = new Map();
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {hidden: id === "checking-page", dataset: {}});
      return elements.get(id);
    }
  };
  let reply;
  globalThis.chrome = {runtime: {sendMessage: () => new Promise(resolve => { reply = resolve; })}};
  const resumed = [];
  globalThis.history = {length: 2};
  globalThis.location = {replace: url => resumed.push(url)};

  await import("../checking.js?fast");
  const target = "https://example.com/next";
  reply({resume: target});
  await setImmediate();
  t.mock.timers.tick(1_000);
  assert.deepEqual(resumed, [target]);
  assert.equal(elements.get("checking-page").hidden, true);
  // A download leaves the tab here, so the page must not stay blank.
  t.mock.timers.tick(2_000);
  assert.equal(elements.get("checking-page").hidden, false);
  assert.equal(elements.get("checking-card").dataset.state, "ok");
  assert.equal(elements.get("back").hidden, false);

  elements.clear();
  await import("../checking.js?slow");
  t.mock.timers.tick(1_000);
  assert.equal(elements.get("checking-page").hidden, false);
  assert.equal(elements.get("checking-card").dataset.state, "checking");
  reply({resume: target});
  await setImmediate();

  elements.clear();
  await import("../checking.js?error");
  reply({error: "Check failed"});
  await setImmediate();
  assert.equal(elements.get("checking-page").hidden, false);
  assert.equal(elements.get("checking-card").dataset.state, "check-error");
  assert.equal(elements.get("again").hidden, false);
});
