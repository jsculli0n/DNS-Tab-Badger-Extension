import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import {test} from "node:test";
import {personalProviders, publicFilters} from "../providers.js";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));

// A provider missing from either list would look like a filter that never answers.
test("the manifest lets the extension contact its DNS providers and nothing else", () => {
  const [connect] = manifest.content_security_policy.extension_pages.match(/(?<=connect-src )[^;]+/);
  const used = [
    ...publicFilters.map(({endpoint}) => new URL(endpoint).origin),
    ...Object.values(personalProviders).map(({host}) => "https://" + host),
    "https://*.doh.safedns.com"
  ].sort();
  assert.deepEqual(connect.split(" ").sort(), used);
  // In host permissions, the wildcard also covers doh.safedns.com itself.
  assert.deepEqual(manifest.host_permissions.toSorted(),
    used.filter(origin => origin !== "https://doh.safedns.com").map(origin => origin + "/*"));
});

test("every file the manifest names is present", () => {
  const files = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page,
    ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
    ...manifest.declarative_net_request.rule_resources.map(({path}) => path),
    ...manifest.web_accessible_resources.flatMap(({resources}) => resources)];
  for (const file of files) assert.ok(existsSync(new URL(file, root)), file);
});
