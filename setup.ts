import { link, mkdir, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";
import provenance from "./provenance/provenance.json";

const release = "aryasaatvik/Muse-Glimmer-1.5-30B-Abliterated-INT4-ExecuTorch";
const version = "0.1.0rc7";

export function runtime(root: string) {
  return Bun.which(join(root, "bin", "muse-inference")) ?? Bun.which("muse-inference");
}

async function run(args: string[], env = process.env) {
  const child = Bun.spawn(args, { env, stdio: ["inherit", "inherit", "inherit"] });
  if ((await child.exited) !== 0) throw Error(`${args[0]} failed. See output above.`);
}

export async function download(dir: string, files = provenance.outputs,
  base = `https://huggingface.co/${release}/resolve/main`) {
  await mkdir(dir, { recursive: true });
  for (const [name, expected] of Object.entries(files)) {
    const target = join(dir, name);
    const existing = await Bun.file(target).exists();
    const path = existing ? target : target + ".part";
    const file = Bun.file(path);
    if (!existing && file.size < expected.bytes) {
      const disk = await statfs(dir);
      if (disk.bavail * disk.bsize < expected.bytes - file.size + 1024 ** 3)
        throw Error(`Insufficient free space for ${name} and 1 GiB of headroom.`);
      console.log(`Downloading ${name} to ${path}`);
      await run(["curl", "-q", "--fail", "--location", "--proto", "=https", "--retry", "3",
        "--continue-at", "-", "--output", path, `${base}/${name}`]);
    }
    console.log(`Verifying ${name}`);
    const hash = new Bun.CryptoHasher("sha256");
    for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
    if (hash.digest("hex") !== expected.sha256)
      throw Error(`SHA-256 mismatch. Move ${path} aside and retry setup.`);
    if (!existing) {
      // Linking fails safely if another process created the destination.
      await link(path, target);
      await unlink(path);
    }
  }
}

export async function setup(root: string, profile: string | undefined, dir: string) {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw Error("Setup requires an Apple Silicon Mac running macOS 26.2 or later.");
  let engine = runtime(root);
  if (!engine) {
    if (!Bun.which("uv")) throw Error("Install uv from https://docs.astral.sh/uv/ and retry setup.");
    await run(["uv", "tool", "install", "--python", "3.12", `muse-inference==${version}`], {
      ...process.env, UV_TOOL_DIR: join(root, "tools"), UV_TOOL_BIN_DIR: join(root, "bin"),
    });
    engine = runtime(root);
    if (!engine) throw Error("Could not locate Muse Inference after installation.");
  }
  console.log(`Using ${engine}`);
  await run([engine, "--version"]);
  if (profile === "meta")
    await run([engine, "pull", "glimmer_1_5", "--variant", "metal-int4-text-vision"]);
  if (profile === "abliterated") await download(dir);
  if (profile) console.log(`Ready. Run glimmer serve ${profile}`);
}
