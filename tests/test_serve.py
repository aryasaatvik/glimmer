"""Run with the Muse environment's Python, without loading a model or opening a port."""

import io
import runpy
import sys
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

from muse_inference import runtime

ROOT = Path(__file__).resolve().parents[1]


class AgentPolicy(unittest.TestCase):
    def test_cli_forwards_session_options(self):
        args = ["serve.py", "serve", "--model", "fixture.pte", "--concurrency", "2",
                "--config", str(ROOT / "abliterated.toml")]
        with (
            patch.object(sys, "argv", args),
            patch.object(runtime, "check_platform"),
            patch.object(runtime, "resolve_model", return_value=Path("fixture.pte")),
            patch.object(runtime, "serve", autospec=True) as serve,
            redirect_stderr(io.StringIO()),
            self.assertRaises(SystemExit) as result,
        ):
            runpy.run_path(str(ROOT / "serve.py"), run_name="__main__")
        self.assertEqual(result.exception.code, 0)
        serve.assert_called_once()
        self.assertEqual(serve.call_args.kwargs, dict(queue_requests=True, evict_idle_sessions=True))
        settings = serve.call_args.args[1]
        self.assertEqual(settings.concurrency, 2)
        self.assertEqual(settings.model_id, "glimmer_1_5_abliterated")


if __name__ == "__main__":
    unittest.main()
