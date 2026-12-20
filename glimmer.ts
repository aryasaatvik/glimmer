#!/usr/bin/env bun
import { runtime, setup } from "./setup";
import { homedir } from "node:os";
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const help = `glimmer setup [meta|abliterated]
glimmer list | status
glimmer serve <meta|abliterated> [--context 128k] [--concurrency 2] [--dry-run]
glimmer serve abliterated [--model-dir DIR] [--no-dflash]

Setup installs Muse Inference via uv if missing. Naming a profile also downloads its weights.
Run one foreground server. Stop it with Ctrl+C before switching.
Concurrency defaults to GLIMMER_CONCURRENCY or 1.
Context defaults to GLIMMER_CONTEXT or 65536 tokens. 1k = 1024 tokens.
Use --model-dir for a folder containing model.pte and pos_embed.bin.`;

const host = "127.0.0.1";
const root = join(Bun.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "glimmer");
const engine = "muse-inference";
const defaultDir = join(root, "models/abliterated");
const models = [
  { name: "meta", id: "glimmer_1_5", port: 8000, label: "Muse Glimmer 1.5" },
  { name: "abliterated", id: "glimmer_1_5_abliterated", port: 8002, label: "Muse Glimmer 1.5 Abliterated" },
] as const;
type Model = (typeof models)[number];

function tokens(value = "65536") {
  const match = /^([1-9]\d*)([km]?)$/i.exec(value);
  if (match) {
    const size = Number(match[1]) * 1024 ** ["", "k", "m"].indexOf(match[2].toLowerCase());
    if (size <= 1048576) return String(size);
  }
  throw Error("Expected a positive context up to 1048576 tokens, e.g. 65536 or 128k");
}

function command(model: Model, context: string, concurrency: string, dir: string, dflash: boolean) {
  if (!/^[1-9]\d*$/.test(concurrency) || !Number.isSafeInteger(Number(concurrency)))
    throw Error("Expected a positive integer for --concurrency");
  const executable = runtime(root);
  if (!executable) throw Error("Run glimmer setup to install Muse Inference.");
  // Resolve uv's entry point, but keep the interpreter inside its virtualenv.
  const python = join(dirname(realpathSync(executable)), "python");
  if (!Bun.which(python)) throw Error("Install Muse Inference with uv. Missing interpreter: " + python);
  const args = [
    python, "-I", "-B", join(import.meta.dir, "serve.py"),
    "serve", "--host", host, "--port", String(model.port),
    "--context", context, "--concurrency", concurrency, dflash ? "--dflash" : "--no-dflash",
  ];
  if (model.name === "abliterated") {
    args.push("--config", join(import.meta.dir, "abliterated.toml"), "--model", join(dir, "model.pte"));
  }
  return args;
}

async function probe(model: Model) {
  try {
    const response = await fetch(`http://${host}:${model.port}/v1/models`, {
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    });
    const body = (await response.json()) as { data: { id: string; context_length?: number }[] };
    const entry = response.ok && body.data.find((item) => item.id === model.id);
    if (entry) return entry.context_length ? `running (${entry.context_length} tokens)` : "running";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ConnectionRefused" || code === "ECONNREFUSED") return "stopped";
  }
  return "busy or unavailable";
}

async function exclusive(work: () => Promise<void>) {
  // Serialize launches even while the engine is loading and its HTTP port is still free.
  const guard = Bun.listen({
    hostname: host,
    port: 18001,
    socket: {
      open(socket) {
        socket.end();
      },
      data() {},
    },
  });
  try {
    await work();
  } finally {
    guard.stop(true);
  }
}

async function serve(args: string[]) {
  await exclusive(async () => {
    for (const model of models) {
      if ((await probe(model)) !== "stopped")
        throw Error(
          `Check port ${model.port} (${model.name}). Stop the existing server with Ctrl+C first.`,
        );
    }
    const child = Bun.spawn(args, { stdio: ["inherit", "inherit", "inherit"] });
    // Ctrl+C already reaches the child in this foreground process group.
    process.on("SIGINT", () => {});
    for (const signal of ["SIGTERM", "SIGHUP"] as const)
      process.on(signal, () => child.kill(signal));
    process.exitCode = await child.exited;
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      concurrency: { type: "string" },
      context: { type: "string", short: "c" },
      "model-dir": { type: "string" },
      "no-dflash": { type: "boolean" },
      "dry-run": { type: "boolean" },
    },
  });
  const [action, name] = positionals;
  if (values.help || Bun.argv.length === 2) return console.log(help);
  if (action === "list" || action === "status") {
    if (positionals.length !== 1 || Object.keys(values).length) throw Error(help);
    for (const model of models) {
      const detail = action === "status" ? await probe(model) : engine;
      console.log(`${model.name}  ${model.label}  http://${host}:${model.port}/v1  ${detail}`);
    }
    return;
  }
  const model = models.find((item) => item.name === name);
  if (action === "setup") {
    if (Object.keys(values).length || positionals.length > 2 || (name !== undefined && !model))
      throw Error(help);
    return exclusive(() => setup(root, name, defaultDir));
  }
  if (action !== "serve" || !model || positionals.length !== 2) throw Error(help);
  const custom = values["model-dir"];
  if (name !== "abliterated" && (custom !== undefined || values["no-dflash"]))
    throw Error("--model-dir and --no-dflash require the abliterated profile");
  if (custom !== undefined && !custom.trim()) throw Error("Expected a model directory");
  const dir = resolve(custom ?? defaultDir);
  const args = command(
    model,
    tokens(values.context ?? Bun.env.GLIMMER_CONTEXT),
    values.concurrency ?? Bun.env.GLIMMER_CONCURRENCY ?? "1",
    dir,
    !values["no-dflash"],
  );
  if (values["dry-run"]) return console.log(args.map((arg) => Bun.$.escape(arg)).join(" "));
  if (name === "abliterated") {
    for (const file of ["model.pte", "pos_embed.bin"]) {
      const path = join(dir, file);
      if (!(await Bun.file(path).exists())) throw Error(`Missing model file: ${path}. Run glimmer setup abliterated or use --model-dir DIR.`);
    }
  }
  await serve(args);
}

try {
  await main();
} catch (error) {
  const message =
    (error as NodeJS.ErrnoException).code === "EADDRINUSE"
      ? "Another glimmer launch is active or port 18001 is busy. Check glimmer status and stop the active server with Ctrl+C."
      : error instanceof Error
        ? error.message
        : String(error);
  console.error("glimmer:", message);
  process.exitCode = 1;
}
