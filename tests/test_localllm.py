import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def plan(*args, **env):
    """What `localllm start` would hand to Strata, using a stand-in that prints its arguments."""
    result = subprocess.run([ROOT / "bin/localllm", "strata-args", *args], capture_output=True, text=True,
                            env={"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], **env})
    return result.returncode, result.stdout.split(), result.stderr


def test_each_name_picks_its_exact_build():
    # Strata downloads a 68 GB model of its own choosing if --model is missing.
    for name, family, build in (("muse", "glimmer", "gsq-rco-iq3_s"), ("inkling", "inkling-2-mini", "sq-20")):
        code, args, _ = plan(name)
        assert code == 0
        assert args[args.index("--family") + 1] == family
        assert args[args.index("--model") + 1] == build


def test_unknown_name_is_refused():
    code, args, err = plan("llama")
    assert code != 0 and args == [] and "muse" in err


def test_only_this_computer_can_connect():
    _, args, _ = plan("muse")
    assert args[args.index("--access") + 1] == "local"


def test_qwen_is_the_default_and_runs_on_mlx():
    result = subprocess.run([ROOT / "bin/localllm", "engine"], capture_output=True, text=True,
                            env={"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "LOCAL_MODEL": ""})
    assert result.stdout.strip() == "mlx"
