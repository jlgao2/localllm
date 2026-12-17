"""Conversation behaviour without loading models or contacting the verifier."""
import io
import runpy
import subprocess
import sys
from pathlib import Path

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


def test_histories_and_reset(monkeypatch, capsys):
    chat = runpy.run_path(str(BIN / "compare.py"))["chat"]
    monkeypatch.setattr(sys, "stdin", io.StringIO("\nfollow\n/reset\nfresh\nexit\nunused\n"))
    seen = []

    def responder(name):
        def reply(messages):
            seen.append([(m["role"], m["content"]) for m in messages])
            return name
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
            raise RuntimeError("generation failed")
        return "done"

    chat(reply, reply, "")
    assert observed[-2:] == [["ok", "done", "next"]] * 2
    assert "generation failed" in capsys.readouterr().err


def test_missing_checkpoint(tmp_path):
    load_pair = runpy.run_path(str(BIN / "compare.py"))["load_pair"]
    (tmp_path / "results.json").write_text('{"model":".","status":"complete","selected_pass":1}')
    with pytest.raises(FileNotFoundError, match="best.safetensors"):
        load_pair(tmp_path)
