// Run: node tests/repeat_guard.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const source = stripTypeScriptTypes(readFileSync(new URL("../pi/orchestrate.ts", import.meta.url), "utf8")).replace(/^import .*typebox.*$/m, "const Type = { Object: (x) => x, String: (x) => x };");
const { default: load } = await import("data:text/javascript," + encodeURIComponent(source));
const on = {};
load({ on: (name, fn) => (on[name] = fn), registerTool() {}, registerCommand() {} });
let aborted = false;
const ctx = { ui: { notify() {} }, abort: () => (aborted = true) };
const call = (input, toolName = "bash") => Boolean(on.tool_call({ toolName, input }, ctx)?.block);

// The loop seen for real: two calls, alternating, forever.
const seen = [];
for (let i = 0; i < 6; i++) seen.push(call("find"), call("README", "read"));
assert.deepEqual(seen, [...Array(5).fill(false), ...Array(7).fill(true)]);
assert.equal(aborted, true);

// Rerunning tests after each different edit is normal work.
on.agent_start(); aborted = false;
for (let i = 0; i < 8; i++) { assert.equal(call(`edit ${i}`, "edit"), false); assert.equal(call("pytest"), false); }
assert.equal(aborted, false);
console.log("repeat guard ok");
