// Run: node tests/orchestrate.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { stripTypeScriptTypes } from "node:module";
const source = stripTypeScriptTypes(readFileSync(new URL("../pi/orchestrate.ts", import.meta.url), "utf8")).replace(/^import .*typebox.*$/m, "const Type = { Object: (x) => x, String: (x) => x };");
const home = (process.env.HOME = mkdtempSync(`${tmpdir()}/orchestrate-`)); // never read the real chats
Object.assign(process.env, { LOCALLLM_RUNNING: "qwen", ROUTE: "cloud", CLOUD_DAILY_LIMIT: "" }); // blank means 10
const { default: load, estimate } = await import("data:text/javascript," + encodeURIComponent(source));
const on = {};
let model;
const pi = { setModel: async (m) => ((model = m), true), getActiveTools: () => [], setActiveTools() {}, setThinkingLevel() {} };
load({ ...pi, on: (name, fn) => (on[name] = fn), registerTool() {}, registerCommand() {} });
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

// $10 a day over all chats. Yesterday does not count, and a forked chat repeats its parent's entries.
const chats = `${home}/.pi/agent/sessions/shop`;
mkdirSync(chats, { recursive: true });
const entry = (id, total, when = new Date()) => ({ id, type: "message", timestamp: when.toISOString(), message: { role: "assistant", usage: usage(total) } });
const save = (name, entries) => writeFileSync(`${chats}/${name}.jsonl`, entries.map((e) => JSON.stringify(e)).join("\n") + "\n{cut off");
const old = entry("old", 50, new Date(Date.now() - 86_400_000));
save("a", [old, entry("one", 6)]);
save("fork", [old, entry("one", 6)]);
let open = [], stopped = false;
const chat = {
	ui: { notify: (text) => notes.push(text), setStatus() {} },
	abort: () => (stopped = true),
	getContextUsage: () => undefined,
	modelRegistry: { find: (provider) => ({ provider, cost: rates }) },
	sessionManager: { getEntries: () => open },
	get model() { return model; },
};
const ask = async () => (await on.input({ text: "refactor", source: "interactive" }, chat), model.provider);
assert.equal(await ask(), "deepseek"); // $6 spent
on.turn_end({}, chat);
assert.equal(stopped, false);
open = [entry("two", 4.5)]; // the open chat takes it to $10.50, in the middle of a run
on.turn_end({}, chat);
assert.equal(stopped, true);
assert.equal(await ask(), "local");
assert.match(notes.at(-1), /limit/);
stopped = false;
on.turn_end({}, chat); // local work is free, so it goes on
assert.equal(stopped, false);
console.log("daily limit ok");
