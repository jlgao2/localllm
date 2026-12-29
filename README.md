# localllm — local AI stack

A terminal-driven local AI setup for Apple Silicon: a local MLX model, a
verify-correct proxy backed by a swappable cloud model, and the Pi agent
harness.

## Components

- **Model** — one at a time on `:8000`:

  | Name | Model | Runs on | Good for |
  |---|---|---|---|
  | `qwen` (default) | Qwen4-35B-A3B, 4-bit | MLX | speed (~60 tokens/s), images |
  | `muse` | Muse Glimmer 1.5 30B | Strata | steadier in tests, images; ~15 tokens/s |
  | `inkling` | Inkling 2 Mini | Strata | trying it out; 20 GB download on first start |

- **Verify-correct proxy** — `:8100`; drafts locally, then a cloud model verifies
  and corrects. Degrades to the local draft if no key / offline.
- **`llm`** — quick verified chat.
- **`vlm`** — quick vision chat (image + prompt) against the same model on `:8000`.
- **`agent`** — opens Pi, the agent harness, on whichever model is running.

## Setup

1. `cp .env.example .env` and fill in an API key (optional — works without one).
2. `bin/localllm start` — starts both servers (first model load ~20-40s).
3. Add `bin/` to PATH — append to `~/.zshrc` (point at wherever you cloned the
   repo; the scripts locate the rest themselves):
   `export PATH="$HOME/Projects/localllm/bin:$PATH"`

## Commands

| Command | Purpose |
|---|---|
| `localllm start [qwen\|muse\|inkling]` | start a model and the proxy |
| `localllm restart muse` | switch model |
| `localllm stop` / `status` | stop everything / see what is running |
| `llm` | interactive verified chat |
| `llm "a question"` | one-shot verified answer |
| `cmd \| llm "instruction"` | pipe stdin into a verified one-shot |
| `vlm "what's this?" img.png` | one-shot vision query (image path/URL + prompt) |
| `agent` | start the model if needed, then open Pi in the current directory |

CLI examples:

```
git diff | llm "what's risky here?"
cat foo.py | llm "review this for bugs"
llm "write a regex for ISO-8601 dates" > regex.txt
cd ~/Projects/myrepo && agent
```

## Vision

`vlm` uses Qwen4 on the main server started by `localllm start` — there is no
separate vision server.

```
vlm "what's in this screenshot?" shot.png
vlm describe ~/Pictures/diagram.jpg
cat context.txt | vlm "use this, then read the chart" chart.png
```

Any argument that is an existing file, an `http(s)://` URL, or a `data:` URI is
attached as an image; everything else is the prompt. Vision goes straight to the
MLX server — it does not pass through the verify-correct proxy. `vlm` reads
`MLX_PORT` / `MLX_MODEL` from `.env`.

## The agent harness

`agent` runs [Pi](https://github.com/earendil-works/pi) 1.12.0, installed with
`npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0`. Its first
request is about 1,600 tokens, against 10,000 or more for Hermes and OpenCode, which
matters when this machine reads the prompt.

### Complex requests go to a cloud model

The local model first sorts each request (about 2 seconds). Simple ones stay on this
Mac. Complex ones go to `CLOUD_MODEL` (default `deepseek/deepseek-v4-pro`), which plans
and hands legwork back to the local model with a `delegate` tool (`pi/orchestrate.ts`).

Before a cloud request Pi shows a rough cost, and afterwards what it came to. These are
list prices built into Pi (DeepSeek's peak rate; off-peak is half). Local work is free.
The message also gives the chat's total so far; `localllm costs` lists every saved chat.

Cloud spending stops at $10 a day (`CLOUD_DAILY_LIMIT`), counted from midnight over all
saved chats. After that requests stay local, and a cloud job that crosses the limit is
stopped after the reply that crossed it. Runs with `--no-session` are not remembered.

**A complex request sends the whole conversation so far to that provider, including any
file contents in it.** To stop that: `/route local` inside Pi, `ROUTE=local agent`, or
`ROUTE=local` in `.env`. `/route cloud` forces the cloud and `/route auto` goes back.

**Pi runs shell commands without asking.** Use it in folders under git.

Model settings are in `~/.pi/agent/models.json`. Keep `temperature` at 1.0: at the
server's default of 0, Qwen4 rambles until it runs out of tokens. Ask the MLX server only
for the loaded model (`localllm running`): it unloads that model to fetch any other name.

Strata is pinned to v0.2.44 (in `bin/localllm`). Install:
`STRATA_FEED=https://github.com/Niko1221/Strata/releases/download/v0.2.44 sh install.sh`,
with `install.sh` from the same release.

## Editor integration

Any editor with an OpenAI-compatible model setting (Continue.dev, Cursor,
Zed) can use the proxy at `http://127.0.0.1:8100/v1`. See
[docs/editor-integration.md](docs/editor-integration.md) for per-editor
config.

## Configuration (`.env`)

- `LOCAL_MODEL` — what `localllm start` runs: `qwen` (default), `muse` or `inkling`.
- `MLX_MODEL` — the Qwen4 weights: a Hugging Face id or a local folder that
  mlx-vlm can load. Default `lmstudio-community/Qwen4-35B-A3B-MLX-4bit`.
  Anything calling `:8000` directly must send this exact name as `model`.
- `VERIFIER_PROVIDER` / `VERIFIER_MODEL` — pick the cloud verifier and cost tier:
  - `anthropic` + `claude-opus-4-7` — max quality
  - `anthropic` + `claude-sonnet-4-6` — balanced (default)
  - `deepseek` + `deepseek-v4-flash` (cheapest) or `deepseek-v4-pro` (flagship reasoner)
  - `zai` + `glm-5.2` — Z.AI flagship, 1M context (OpenAI-compatible)
  - `openai` + a GPT model — alternative
  - `openai-compatible` + `VERIFIER_BASE_URL` — any other OpenAI-compatible API

## Troubleshooting

- `model: not responding` → check `.run/mlx.log` (Qwen4) or `strata logs` (Muse, Inkling); the model may still be loading.
- Out of memory → stop other heavy apps (simulators), or switch `MLX_MODEL` to a
  smaller model such as `mlx-community/Qwen3.8-27B-4bit` (about half the memory).
- Answers tagged `⚠ unverified` → no verifier API key set; add one to `.env`.
- The MLX server **auto-restarts** if it crashes — `bin/mlx-supervisor` wraps it; crash history stays in `.run/mlx.log`.
- Heavy agentic use exhausting GPU memory? Raise the limit: `sudo bash macos/install-gpu-limit.sh`.
