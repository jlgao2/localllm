// Run: node tests/orchestrate.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const source = stripTypeScriptTypes(readFileSync(new URL("../pi/orchestrate.ts", import.meta.url), "utf8")).replace(/^import .*typebox.*$/m, "const Type = { Object: (x) => x, String: (x) => x };");
const { default: load, estimate } = await import("data:text/javascript," + encodeURIComponent(source));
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

// Real cost of the two small refactors this is based on: $0.018 and $0.013 at these rates.
const rates = { input: 1.32, output: 3.96, cacheRead: 0.044 };
assert.ok(estimate(rates, 0) > 0.01 && estimate(rates, 0) < 0.03);
assert.ok(estimate(rates, 100_000) > estimate(rates, 0) + 0.1);
const notes = [];
const usage = (total) => ({ cost: { total } });
const saved = [ // a chat with an earlier request, a free local reply, and a paid summary
	{ type: "message", message: { role: "assistant", usage: usage(0.5) } },
	{ type: "message", message: { role: "assistant", usage: usage(0) } },
	{ type: "message", message: { role: "user" } },
	{ type: "compaction", usage: usage(0.1) },
	{ type: "message", message: { role: "assistant", usage: usage(0.02) } },
];
const ui = { ui: { notify: (text) => notes.push(text) }, sessionManager: { getEntries: () => saved } };
for (const total of [0.012, 0.008]) on.message_end({ message: { role: "assistant", usage: { cost: { total } } } });
on.agent_settled({}, ui); on.agent_settled({}, ui);
assert.deepEqual(notes, ["this request cost $0.02, this chat so far $0.62"]); // added up once, then reset
console.log("cost ok");
