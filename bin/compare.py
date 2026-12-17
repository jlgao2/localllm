"""Local, separate chat histories for a Qwen3 checkpoint and its base."""
import json
import os
import sys
from pathlib import Path

RUN = Path(__file__).resolve().parents[2] / "curiosity-coach/.superpowers/cross-subject-20261217/2048/raw"


def load_pair(run: Path):
    info = json.loads((run / "results.json").read_text())
    if info["status"] != "complete" or not info.get("selected_pass"):
        raise ValueError(f"No completed training checkpoint in {run}")
    weights = run / "best.safetensors"
    if not weights.is_file():
        raise FileNotFoundError(weights)
    source = Path(info["model"])
    if not source.is_dir():
        raise FileNotFoundError(source)

    os.environ["HF_HUB_OFFLINE"] = "1"
    import mlx.core as mx
    from mlx_lm import load, stream_generate

    mx.set_cache_limit(512 * 1024**2)
    base, tokenizer = load(str(source))
    tokenizer.eos_token_ids = (151643, 151645)
    base.set_dtype(mx.float32)
    mx.eval(base.parameters())
    trained, _ = load(str(source), lazy=True)
    trained.load_weights(str(weights), strict=True)
    trained.set_dtype(mx.float32)
    mx.eval(trained.parameters())

    def responder(model):
        def reply(messages):
            text = tokenizer.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
            )
            tokens = tokenizer.encode(text, add_special_tokens=False)
            if len(tokens) + 512 > model.args.max_position_embeddings:
                raise ValueError("Chat is full. Use /reset or shorten your message.")
            for chunk in stream_generate(model, tokenizer, prompt=tokens, max_tokens=512):
                yield chunk.text

        return reply

    return responder(base), responder(trained)


def print_reply(label, pieces):
    print(f"\n{label}: ", end="", flush=True)
    text = ""
    for piece in pieces:
        print(piece, end="", flush=True)
        text += piece
    text = text.strip()
    print("" if text else "[silent]", flush=True)
    return text


def chat(base, trained, initial: str):
    left, right = [], []
    while True:
        try:
            prompt = initial or input("\n› ")
        except EOFError:
            return
        initial = ""
        if prompt.strip() in {"exit", "quit"}:
            return
        if prompt.strip() == "/reset":
            left.clear()
            right.clear()
            print("Both chats reset.")
            continue
        if not prompt.strip():
            continue
        user = {"role": "user", "content": prompt}
        try:
            first = print_reply("Base", base(left + [user]))
            second = print_reply("Trained", trained(right + [user]))
        except Exception as exc:
            print(flush=True)
            print(f"Turn discarded for both models: {exc}", file=sys.stderr)
            continue
        left.extend([user, {"role": "assistant", "content": first}])
        right.extend([user, {"role": "assistant", "content": second}])


if __name__ == "__main__":
    if sys.argv[1:] in (["--help"], ["-h"]):
        print('llm --compare ["opening message"]')
        print("Chat with base and trained Qwen3 locally. /reset clears both chats. exit quits.")
        sys.exit()
    print("Loading local Qwen3 base and trained models…", file=sys.stderr, flush=True)
    try:
        pair = load_pair(RUN)
    except Exception as exc:
        sys.exit(f"Cannot load comparison: {exc}")
    print("Base and Trained • separate histories • /reset to start over • exit to quit")
    try:
        chat(*pair, " ".join(sys.argv[1:]))
    except KeyboardInterrupt:
        print()
