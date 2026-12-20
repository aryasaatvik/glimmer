# glimmer

Run Muse Glimmer 1.5 on Apple Silicon. Choose Meta’s original model or a community abliterated INT4 export. Both accept text, images and MP4 video and return text through a local OpenAI-compatible API.

## Quick start

Use an Apple Silicon Mac running macOS 26.2 or later. Install [Bun](https://bun.sh/) for the CLI and [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python tools. You can skip uv if `muse-inference` is already on your PATH.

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

## Switch models

Press Ctrl+C in the server terminal before switching. Each profile needs setup only once.

```sh
glimmer setup abliterated
glimmer serve abliterated
```

The second setup downloads [Muse Glimmer 1.5 30B Abliterated INT4](https://huggingface.co/aryasaatvik/Muse-Glimmer-1.5-30B-Abliterated-INT4-ExecuTorch) and verifies both files against [SHA-256 checksums](provenance/checksums.sha256). Allow 17.95 GB for the export plus room for the runtime and temporary files. Rerun setup to resume an interrupted transfer.

**Use the abliterated model for controlled evaluation.** It can produce harmful instructions. Keep the server local and review tool actions before execution.

| Profile | API base URL | Model ID |
| --- | --- | --- |
| `meta` | `http://127.0.0.1:8000/v1` | `glimmer_1_5` |
| `abliterated` | `http://127.0.0.1:8002/v1` | `glimmer_1_5` |

Both profiles use [Muse Inference](https://github.com/meta-models/muse-inference). Clients distinguish them by port. The CLI runs one foreground server at a time and reserves loopback port 18001 during setup and serving. Direct runtime launches bypass this lock. If you change the selected checkpoint outside Glimmer, rerun `glimmer setup meta` to restore Meta’s selection.

## Inspect and customize

```sh
glimmer list
glimmer status
glimmer serve meta --context 128k --dry-run
glimmer serve abliterated --model-dir /path/to/export --no-dflash
```

Status checks the endpoint and model ID. It cannot identify the weights behind a server you started separately. The default context is 65,536 tokens. Larger contexts require more memory and may need a matching client setting.

Glimmer stores its files under `$XDG_DATA_HOME/glimmer` or `~/.local/share/glimmer`. The abliterated profile expects `model.pte` and `pos_embed.bin` in `models/abliterated/`. Use `--model-dir` to serve an existing export in place. Verify those files yourself before loading. DFlash speculative decoding is enabled by default for this profile.

## Model and evaluation

Saatvik Arya exported [Electroglyph’s INT4 checkpoint](https://huggingface.co/electroglyph/Muse-Glimmer-1.5-30B-INT4-uncensored) with Meta’s vision encoder and DFlash draft model. On one M4 Max, the export decoded 52.9 tokens/s with DFlash and 26.3 without it. See the [local tests and limitations](benchmarks/README.md) and [export inputs and commands](provenance/provenance.json).

## Development

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun ./glimmer.ts list
```

The tests run without model weights. The CLI is [MIT licensed](LICENSE). Model weights and upstream software retain their respective terms. Review [Meta’s usage policy](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B/blob/main/USAGE_POLICY.md) before use.
