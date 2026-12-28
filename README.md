# locallmm — local AI stack

A terminal-driven local AI setup for Apple Silicon: a local MLX model, a
verify-correct proxy backed by a swappable cloud model, and the Hermes Agent
harness.

## Components

- **Engine** — `mlx_vlm.server` runs Qwen4-35B-A3B (4-bit MLX, ~33 GB in use) on
  `:8000`. It reads images too. Reasoning is off unless a request sets
  `reasoning_effort` (`low` / `high` / `xhigh`); the proxy doesn't set it.
- **Verify-correct proxy** — `:8100`; drafts locally, then a cloud model verifies
  and corrects. Degrades to the local draft if no key / offline.
- **`llm`** — quick verified chat.
- **`vlm`** — quick vision chat (image + prompt) against the same model on `:8000`.
- **`hermes chat`** — the agent harness (tools, memory, multi-step).

## Setup

1. `cp .env.example .env` and fill in an API key (optional — works without one).
2. `bin/locallmm start` — starts both servers (first model load ~20-40s).
3. Add `bin/` to PATH — append to `~/.zshrc` (point at wherever you cloned the
   repo; the scripts locate the rest themselves):
   `export PATH="$HOME/Projects/locallmm/bin:$PATH"`

## Commands

| Command | Purpose |
|---|---|
| `locallmm start` / `stop` / `restart` / `status` | manage the servers |
| `llm` | interactive verified chat |
| `llm "a question"` | one-shot verified answer |
| `cmd \| llm "instruction"` | pipe stdin into a verified one-shot |
| `vlm "what's this?" img.png` | one-shot vision query (image path/URL + prompt) |
| `agent` | preflight the stack, then `hermes chat` from cwd |
| `hermes chat` | agentic assistant (auto-loads `AGENTS.md` from cwd) |

CLI examples:

```
git diff | llm "what's risky here?"
cat foo.py | llm "review this for bugs"
llm "write a regex for ISO-8601 dates" > regex.txt
cd ~/Projects/myrepo && agent
```

## Vision

Qwen4 reads images itself, so vision uses the main server started by
`locallmm start` — there is no separate vision server.

```
vlm "what's in this screenshot?" shot.png
vlm describe ~/Pictures/diagram.jpg
cat context.txt | vlm "use this, then read the chart" chart.png
```

Any argument that is an existing file, an `http(s)://` URL, or a `data:` URI is
attached as an image; everything else is the prompt. Vision goes straight to the
MLX server — it does not pass through the verify-correct proxy. `vlm` reads
`MLX_PORT` / `MLX_MODEL` from `.env`.

## Using the local model in Hermes Agent

Hermes Agent's `lmstudio` provider is wired to the local MLX server via
`LM_BASE_URL` in `~/.hermes/.env`. Your existing Hermes default model is
untouched — to run the agent on the local model:

```
hermes chat --provider lmstudio --model <your MLX_MODEL value from .env>
```

Use the exact `MLX_MODEL` value: `mlx_vlm.server` unloads its model to fetch
whatever model a request names.

Or switch to it mid-session with Hermes's `/model` command.

## Editor integration

Any editor with an OpenAI-compatible model setting (Continue.dev, Cursor,
Zed) can use the proxy at `http://127.0.0.1:8100/v1`. See
[docs/editor-integration.md](docs/editor-integration.md) for per-editor
config.

## Configuration (`.env`)

- `MLX_MODEL` — the local model: a Hugging Face id or a local folder that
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

- `mlx: not responding` → check `.run/mlx.log`; the model may still be loading.
- Out of memory → stop other heavy apps (simulators), or switch `MLX_MODEL` to a
  smaller model such as `mlx-community/Qwen3.8-27B-4bit` (about half the memory).
- Answers tagged `⚠ unverified` → no verifier API key set; add one to `.env`.
- The MLX server **auto-restarts** if it crashes — `bin/mlx-supervisor` wraps it; crash history stays in `.run/mlx.log`.
- Heavy agentic use exhausting GPU memory? Raise the limit: `sudo bash macos/install-gpu-limit.sh`.
