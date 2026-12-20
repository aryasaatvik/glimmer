"""Apply Muse's OpenCode launch policy to a standalone server shared with Pi."""

from functools import partial
from inspect import signature

from muse_inference import cli, runtime


if __name__ == "__main__":
    # cli.main imports runtime.serve lazily. Keep Muse's own argument parsing,
    # artifact selection and signal handling. Only this process sees the override.
    policy = dict(queue_requests=True, evict_idle_sessions=True)
    if not policy.keys() <= signature(runtime.serve).parameters.keys():
        raise SystemExit("glimmer: installed Muse runtime lacks the expected session options")
    runtime.serve = partial(runtime.serve, **policy)
    raise SystemExit(cli.main())
