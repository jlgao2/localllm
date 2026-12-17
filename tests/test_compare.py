"""Conversation behaviour without loading models or contacting the verifier."""
import io
import runpy
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

BIN = Path(__file__).resolve().parents[1] / "bin"


def test_compare_dispatches_to_local_help():
    result = subprocess.run(
        [sys.executable, BIN / "llm", "--compare", "--help"],
        input="", text=True, capture_output=True, env={"PROXY_PORT": "0"}, timeout=10,
    )
    assert result.returncode == 0, result.stderr
    assert "llm --compare" in result.stdout and "/reset" in result.stdout


@pytest.mark.parametrize("pipe,expected", [("", "question"), ("notes", "question\n\nnotes")])
def test_plain_and_piped_use_verified_chat(monkeypatch, capsys, pipe, expected):
    main = runpy.run_path(str(BIN / "llm"))["main"]
    monkeypatch.setattr(sys, "argv", ["llm", "question"])
    monkeypatch.setattr(sys, "stdin", io.StringIO(pipe))
    monkeypatch.setitem(main.__globals__, "ask", lambda messages: messages[0]["content"])
    main()
    assert capsys.readouterr().out.strip() == expected


def test_live_chunks(monkeypatch):
    chat = runpy.run_path(str(BIN / "compare.py"))["chat"]
    monkeypatch.setattr(sys, "stdin", io.StringIO("exit\n"))
    output = io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(output, encoding="utf-8"))

    def base(messages):
        assert output.getvalue().endswith(b"Base: ")
        yield "hel"
        captured = output.getvalue().decode()
        assert "Base: hel" in captured
        yield "lo"

    def trained(messages):
        assert output.getvalue().endswith(b"Trained: ")
        yield "wor"
        captured = output.getvalue().decode()
        assert "Trained: wor" in captured
        yield "ld"

    chat(base, trained, "start")
    text = output.getvalue().decode()
    assert text.index("Base: hello") < text.index("Trained: world")


def test_silent_replies(monkeypatch, capsys):
    chat = runpy.run_path(str(BIN / "compare.py"))["chat"]
    monkeypatch.setattr(sys, "stdin", io.StringIO("exit\n"))
    chat(lambda messages: iter(()), lambda messages: iter([""]), "start")
    text = capsys.readouterr().out
    assert "Base: [silent]" in text and "Trained: [silent]" in text


def test_histories_and_reset(monkeypatch, capsys):
    chat = runpy.run_path(str(BIN / "compare.py"))["chat"]
    monkeypatch.setattr(sys, "stdin", io.StringIO("\nfollow\n/reset\nfresh\nexit\nunused\n"))
    seen = []

    def responder(name):
        def reply(messages):
            seen.append([(m["role"], m["content"]) for m in messages])
            yield name[:2]
            yield name[2:]
        return reply

    chat(responder("apples"), responder("pears"), "start")
    first = [("user", "start")]
    fresh = [("user", "fresh")]
    assert seen == [
        first, first,
        first + [("assistant", "apples"), ("user", "follow")],
        first + [("assistant", "pears"), ("user", "follow")],
        fresh, fresh,
    ]
    text = capsys.readouterr().out
    assert text.count("Base: apples") == text.count("Trained: pears") == 3


def test_failure_keeps_histories_aligned(monkeypatch, capsys):
    chat = runpy.run_path(str(BIN / "compare.py"))["chat"]
    monkeypatch.setattr(sys, "stdin", io.StringIO("ok\nfailed\nnext\n"))
    observed = []

    def reply(messages):
        observed.append([m["content"] for m in messages])
        if len(observed) == 4:
            yield "partial"
            raise RuntimeError("generation failed")
        yield "done"

    chat(reply, reply, "")
    assert observed[-2:] == [["ok", "done", "next"]] * 2
    captured = capsys.readouterr()
    assert "Trained: partial" in captured.out
    assert "generation failed" in captured.err


def test_selected_source():
    run = runpy.run_path(str(BIN / "compare.py"))["RUN"]
    assert run.name == "raw"
    assert run.parent.name == "2048"


@pytest.mark.parametrize("stop", [151643, 151645])
def test_both_replies_stop_at_end_marker(tmp_path, monkeypatch, stop):
    (tmp_path / "results.json").write_text('{"model":".","status":"complete","selected_pass":1}')
    (tmp_path / "best.safetensors").touch()
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setitem(sys.modules, "mlx", MagicMock())
    monkeypatch.setitem(sys.modules, "mlx.core", sys.modules["mlx"].core)
    model = MagicMock()
    model.args.max_position_embeddings = 1024
    tokenizer = MagicMock(eos_token_ids=set())

    def stream(model, tokenizer, **kwargs):
        for token, text in [(1, "hello"), (stop, "end"), (2, "next")]:
            if token in tokenizer.eos_token_ids:
                break
            yield SimpleNamespace(text=text)

    library = SimpleNamespace(load=lambda *a, **kw: (model, tokenizer), stream_generate=stream)
    monkeypatch.setitem(sys.modules, "mlx_lm", library)
    load_pair = runpy.run_path(str(BIN / "compare.py"))["load_pair"]
    for reply in load_pair(tmp_path):
        assert "".join(reply([{"role": "user", "content": "Hi"}])) == "hello"


def test_missing_checkpoint(tmp_path):
    load_pair = runpy.run_path(str(BIN / "compare.py"))["load_pair"]
    (tmp_path / "results.json").write_text('{"model":".","status":"complete","selected_pass":1}')
    with pytest.raises(FileNotFoundError, match="best.safetensors"):
        load_pair(tmp_path)
