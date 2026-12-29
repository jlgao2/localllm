// Sends complex requests to a cloud model, which plans and hands legwork back to the local one.
// Loaded by bin/agent. The local model does the sorting; if that fails, the request stays local.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const LOCAL = `http://127.0.0.1:${process.env.MLX_PORT ?? 8000}/v1/chat/completions`;
const [CLOUD_PROVIDER, CLOUD_MODEL] = (process.env.CLOUD_MODEL || "deepseek/deepseek-v4-pro").split("/");
const WORKER_TIMEOUT_MS = 5 * 60_000;
const SESSIONS = join(homedir(), ".pi/agent/sessions");
const limit = Number.parseFloat(process.env.CLOUD_DAILY_LIMIT ?? "");
const DAILY_LIMIT = Number.isNaN(limit) ? 10 : limit; // dollars; a blank or mistyped setting must not mean "no limit"

const SORT = `You sort requests for a coding assistant. Reply with one word.
COMPLEX: needs planning or judgement across several files or steps, such as designing, refactoring, migrating, hard debugging with an unknown cause, security or architecture review, or weighing options.
SIMPLE: everything else, such as questions, explanations, reading, searching, summarising, renaming, running commands, or a small edit in a known place.
A short follow-up such as "yes" or "go on" gets the same answer as the previous request.`;

export async function sort(model: string, text: string, previous?: { text: string; complex: boolean }): Promise<boolean> {
	const before = previous ? `Previous request (${previous.complex ? "COMPLEX" : "SIMPLE"}): ${previous.text.slice(0, 500)}\n\n` : "";
	const muse = model.startsWith("glimmer"); // cannot turn its reasoning off
	const response = await fetch(LOCAL, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		signal: AbortSignal.timeout(30_000),
		body: JSON.stringify({
			model,
			temperature: 0,
			max_tokens: muse ? 600 : 5,
			reasoning_effort: muse ? "low" : "off",
			messages: [
				{ role: "system", content: SORT },
				{ role: "user", content: `${before}Request: ${text.slice(0, 4000)}\n\nCOMPLEX or SIMPLE?` },
			],
		}),
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return /complex/i.test((await response.json()).choices[0].message.content ?? "");
}

const dollars = (n: number) => (n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);

// Rough cost of one complex request. Measured on two small refactors: 4 calls, about 700 tokens
// written per call, about 3,000 tokens of instructions. Long jobs make more calls and cost more.
export function estimate(cost: { input: number; output: number; cacheRead: number }, contextTokens: number): number {
	const calls = 4;
	const prompt = contextTokens + 3000;
	return (prompt * cost.input + (calls - 1) * prompt * cost.cacheRead + calls * 700 * cost.output) / 1e6;
}

// Everything a saved chat has cost, including summaries of long chats.
const chatCost = (entries: any[]) => entries.reduce((sum, e) => sum + ((e.usage ?? e.message?.usage)?.cost?.total ?? 0), 0);

// Spent since midnight in all saved chats plus the open one. Forked chats repeat entries, so count each id once.
function spentToday(open: any[]): number {
	const midnight = new Date().setHours(0, 0, 0, 0);
	const today = new Map<string, any>();
	const add = (e: any) => Date.parse(e.timestamp) >= midnight && today.set(e.id, e);
	open.forEach(add);
	for (const name of existsSync(SESSIONS) ? (readdirSync(SESSIONS, { recursive: true }) as string[]) : []) {
		const path = join(SESSIONS, name);
		if (!name.endsWith(".jsonl") || statSync(path).mtimeMs < midnight) continue;
		for (const line of readFileSync(path, "utf8").split("\n")) {
			try {
				add(JSON.parse(line));
			} catch {} // a line still being written
		}
	}
	return chatCost([...today.values()]);
}

function runWorker(model: string, task: string, cwd: string, signal?: AbortSignal): Promise<string> {
	return new Promise((resolve, reject) => {
		const args = ["-e", fileURLToPath(import.meta.url), "--provider", "local", "--model", model, "--thinking", "low", "--no-session", "-p", task];
		const child = spawn("pi", args, { cwd, stdio: ["ignore", "pipe", "pipe"], signal, timeout: WORKER_TIMEOUT_MS, env: { ...process.env, ROUTE: "local" } });
		const stop = () => child.kill(); // the worker must not outlive Pi
		process.once("exit", stop);
		child.on("close", () => process.off("exit", stop));
		let out = "";
		let err = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (err += d));
		child.on("error", reject);
		child.on("close", (code) =>
			code === 0 ? resolve(out.trim().slice(0, 20_000)) : reject(new Error(`worker stopped (${code}): ${err.slice(-500)}`)),
		);
	});
}

export default function (pi: ExtensionAPI) {
	let mode = process.env.ROUTE || "auto"; // auto | local | cloud
	const localModel = process.env.LOCALLLM_RUNNING; // set by bin/agent
	let previous: { text: string; complex: boolean } | undefined;

	pi.registerTool({
		name: "delegate",
		label: "Delegate",
		defaultActive: false,
		description:
			"Give one narrow, self-contained job to a local worker with read, bash, edit and write tools in the same directory. It sees none of this conversation.",
		promptGuidelines: [
			"Plan and decide yourself; use delegate for legwork: reading many files, extracting, searching, and mechanical edits.",
			"For each delegate job give exact paths, the output format, and a check the worker can run. Verify what it returns.",
		],
		parameters: Type.Object({ task: Type.String({ description: "The complete job, with paths and expected output" }) }),
		executionMode: "sequential", // one local model, one job at a time
		async execute(_id, { task }, signal, _onUpdate, ctx) {
			if (!localModel) throw new Error("no local model is running");
			const text = await runWorker(localModel, task, ctx.cwd, signal);
			return { content: [{ type: "text", text }], details: {} };
		},
	});

	pi.registerCommand("route", {
		description: "Where requests go: auto, local or cloud",
		handler: async (args, ctx) => {
			if (["auto", "local", "cloud"].includes(args.trim())) mode = args.trim();
			ctx.ui.notify(`route: ${mode}`, "info");
		},
	});

	// Small models can repeat the same calls forever. A call not seen before counts as progress.
	const repeats = new Map<string, number>();
	pi.on("agent_start", () => repeats.clear());
	pi.on("tool_call", (event, ctx) => {
		const call = event.toolName + JSON.stringify(event.input);
		if (!repeats.has(call)) for (const key of repeats.keys()) repeats.set(key, 0);
		const count = (repeats.get(call) ?? 0) + 1;
		repeats.set(call, count);
		if (count > 5) {
			ctx.ui.notify("stopped: the model kept repeating the same step", "warning");
			ctx.abort();
		}
		if (count > 2) return { block: true, reason: "You already ran this exact call twice and have its result above. Use it, or do something different." };
	});

	let spent = 0; // cloud cost of the current request
	pi.on("message_end", (event) => {
		if (event.message.role === "assistant") spent += event.message.usage?.cost?.total ?? 0;
	});
	pi.on("agent_settled", (_event, ctx) => {
		if (spent > 0) ctx.ui.notify(`this request cost ${dollars(spent)}, this chat so far ${dollars(chatCost(ctx.sessionManager.getEntries()))}`, "info");
		spent = 0;
	});

	pi.on("turn_end", (_event, ctx) => {
		if (ctx.model?.provider === "local" || spentToday(ctx.sessionManager.getEntries()) < DAILY_LIMIT) return;
		ctx.ui.notify(`stopped: today's cloud limit of $${DAILY_LIMIT} is used up`, "warning");
		ctx.abort();
	});

	pi.on("input", async (event, ctx) => {
		// Messages sent while a run is going belong to that run.
		if (event.source === "extension" || event.streamingBehavior || !localModel) return { action: "continue" };
		let complex = mode === "cloud";
		if (mode === "auto") {
			try {
				complex = await sort(localModel, event.text, previous);
			} catch (error) {
				ctx.ui.notify(`could not sort the request, staying local: ${error}`, "warning");
			}
		}
		if (complex && spentToday(ctx.sessionManager.getEntries()) >= DAILY_LIMIT) {
			ctx.ui.notify(`today's cloud limit of $${DAILY_LIMIT} is used up, staying local`, "warning");
			complex = false;
		}
		const target = complex ? ctx.modelRegistry.find(CLOUD_PROVIDER, CLOUD_MODEL) : ctx.modelRegistry.find("local", localModel);
		if (target && (await pi.setModel(target))) {
			const tools = pi.getActiveTools().filter((t) => t !== "delegate");
			pi.setActiveTools(complex ? [...tools, "delegate"] : tools);
			pi.setThinkingLevel(complex ? "high" : "low");
			if (complex) {
				const guess = estimate(target.cost, ctx.getContextUsage()?.tokens ?? 0);
				ctx.ui.notify(`sending to ${CLOUD_MODEL}, roughly ${dollars(guess)}; more for a long job`, "info");
			}
			ctx.ui.setStatus("route", complex ? `cloud: ${CLOUD_MODEL}` : "local");
		} else if (complex) {
			ctx.ui.notify(`no key for ${CLOUD_PROVIDER}, staying local`, "warning");
		}
		previous = { text: event.text, complex };
		return { action: "continue" };
	});
}
