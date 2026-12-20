# glimmer

Run Muse Glimmer 1.5 on Apple Silicon. Choose Meta’s original model or a community abliterated INT4 export. Both accept text, images and MP4 video and return text through a local OpenAI-compatible API.

On macOS 26.2 or later, [run the abliterated export directly with Muse Inference](#direct-muse-inference-setup) or [use the Glimmer CLI](#glimmer-cli-setup) to download and switch between models.

## Direct Muse Inference setup

This route works without Bun. Download `model.pte`, `pos_embed.bin` and `checksums.sha256` from [Hugging Face](https://huggingface.co/aryasaatvik/Muse-Glimmer-1.5-30B-Abliterated-INT4-ExecuTorch/tree/main) into the same directory (17.95 GB total).

**Use the abliterated model for controlled evaluation.** It can produce harmful instructions. Keep the server local and review tool actions before execution.

If you need Muse Inference, install it with [uv](https://docs.astral.sh/uv/getting-started/installation/).

```sh
uv tool install --python 3.12 'muse-inference==0.1.0rc7'
```

From the download directory, verify both files before starting the server.

```sh
shasum -a 256 -c checksums.sha256 && \
  muse-inference serve \
    --model "$PWD/model.pte" \
    --host 127.0.0.1 --port 8002 \
    --context 65536 --concurrency 4 --dflash
```

Point your client at `http://127.0.0.1:8002/v1` and select `glimmer_1_5`. Press Ctrl+C to stop the server before starting another model.

## Glimmer CLI setup

Install [Bun](https://bun.sh/) for the CLI and [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python tools. Glimmer needs a Python environment with a `python` executable beside the resolved `muse-inference` entry point. A uv tool install provides both.

```sh
bun add -g @aryasaatvik/glimmer
glimmer setup meta
glimmer serve meta
```

Setup reuses Muse Inference or installs version `0.1.0rc7` with Python 3.12 in Glimmer’s data directory. It then asks Muse Inference to download and select Meta’s `metal-int4-text-vision` checkpoint. Run `glimmer setup` without a profile to install just the runtime.

In another terminal, try a request.

```sh
curl http://127.0.0.1:8000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"glimmer_1_5","messages":[{"role":"user","content":"Why is the sky blue?"}],"max_tokens":512}'
```

### Switch models

Press Ctrl+C in the server terminal before switching. Each profile needs setup only once.

```sh
glimmer setup abliterated
glimmer serve abliterated
```

The second setup downloads [Muse Glimmer 1.5 30B Abliterated INT4](https://huggingface.co/aryasaatvik/Muse-Glimmer-1.5-30B-Abliterated-INT4-ExecuTorch) and verifies both files against [SHA-256 checksums](provenance/checksums.sha256). Allow 17.95 GB for the export plus room for the runtime and temporary files. Rerun setup to resume an interrupted transfer.

| Profile | API base URL | Model ID |
| --- | --- | --- |
| `meta` | `http://127.0.0.1:8000/v1` | `glimmer_1_5` |
| `abliterated` | `http://127.0.0.1:8002/v1` | `glimmer_1_5_abliterated` |

**Upgrading from 0.1.0** — Change the model ID for port 8002 to `glimmer_1_5_abliterated` when using the CLI. Your existing weights still work. The direct Muse command above still uses `glimmer_1_5`. The CLI now defaults to one concurrent request for either profile. Pass `--concurrency 4` to restore the previous abliterated setting.

Both profiles use [Muse Inference](https://github.com/meta-models/muse-inference). The CLI runs one foreground server at a time and reserves loopback port 18001 during setup and serving. Direct runtime launches bypass this lock. If you change the selected checkpoint outside Glimmer, rerun `glimmer setup meta` to restore Meta’s selection.

## Inspect and customize

```sh
glimmer list
glimmer status
glimmer serve meta --context 128k --concurrency 2 --dry-run
glimmer serve abliterated --model-dir /path/to/export --no-dflash
```

Status checks the endpoint and model ID. It cannot identify the weights behind a server you started separately. The default context is 65,536 tokens. Larger contexts require more memory and may need a matching client setting.

Glimmer stores its files under `$XDG_DATA_HOME/glimmer` or `~/.local/share/glimmer`. The abliterated profile expects `model.pte` and `pos_embed.bin` in `models/abliterated/`. Use `--model-dir` to serve an existing export in place. Verify those files yourself before loading. DFlash speculative decoding is enabled by default for this profile.

Set `GLIMMER_CONTEXT` and `GLIMMER_CONCURRENCY` in your shell to change the defaults. Command-line flags take precedence. Each additional slot can increase memory use. Extra chat requests wait for a free slot. Muse can discard an idle session’s cached state to admit a new conversation, so resuming a chat may require processing its history again.

Glimmer enables the queue and idle-session eviction through the Python runtime used by [Meta’s OpenCode launcher](https://github.com/meta-models/muse-inference/blob/2324b706ff1ff6d140b4cff1961caf16d2e0570b/python/src/muse_inference/launch.py#L357-L365). This affects only the launched process. If another Muse version lacks those options, use the tested `0.1.0rc7` release.

## OpenCode and Pi

Start one profile, then select the matching model in your client. The examples use a 65,536-token context. Adjust the client limits if you change the server context.

- **OpenCode** — Merge [the provider example](examples/opencode.json) into your OpenCode config. For separate chat, title and compaction sessions and local MP4 attachments, link the bundled plugin as shown below. Restart OpenCode and select the model under Muse Inference in `/models`.
- **Pi** — Merge [the provider example](examples/pi.json) into `~/.pi/agent/models.json`. It enables session affinity and text and image input. Select a model with `/model`.

For a default global Bun install, run this once to link the OpenCode plugin.

```sh
plugins="${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins"
mkdir -p "$plugins"
ln -s "${BUN_INSTALL:-$HOME/.bun}/install/global/node_modules/@aryasaatvik/glimmer/opencode.js" "$plugins/glimmer.js"
```

The plugin targets OpenCode 2.6.5 and Desktop 2.4.1. It forwards the newest inline MP4 up to 20 MiB to the matching local endpoint. Unsent clips expire after one minute. Images use OpenCode’s native attachment handling.

## Model and evaluation

The abliterated ExecuTorch export combines [Electroglyph’s INT4 checkpoint](https://huggingface.co/electroglyph/Muse-Glimmer-1.5-30B-INT4-uncensored) with Meta’s vision encoder and DFlash draft model. On one M4 Max, the export decoded 52.9 tokens/s with DFlash and 26.3 without it. See the [local tests and limitations](benchmarks/README.md) and [export inputs and commands](provenance/provenance.json).

## Development

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun ./glimmer.ts list
```

The tests run without model weights. The CLI is [MIT licensed](LICENSE). Model weights and upstream software retain their respective terms. Review [Meta’s usage policy](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B/blob/main/USAGE_POLICY.md) before use.
