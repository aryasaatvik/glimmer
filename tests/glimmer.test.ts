import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Resolve a uv-style link without requiring Muse or Python on the test machine.
const bin = mkdtempSync(join(realpathSync(tmpdir()), "glimmer-test-"));
const tool = join(bin, "entrypoint");
writeFileSync(tool, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
symlinkSync(tool, join(bin, "muse-inference"));
symlinkSync(tool, join(bin, "python"));
afterAll(() => {
  for (const name of ["muse-inference", "python", "entrypoint"]) unlinkSync(join(bin, name));
  rmdirSync(bin);
});

function run(...args: string[]) {
  return withConfig({}, ...args);
}

function withConfig(config: { context?: string; concurrency?: string }, ...args: string[]) {
  const result = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../glimmer.ts"), ...args],
    {
      env: {
        ...process.env,
        PATH: bin,
        GLIMMER_CONTEXT: config.context,
        GLIMMER_CONCURRENCY: config.concurrency,
        XDG_DATA_HOME: "/test data",
      },
    },
  );
  return { code: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
}

test("Meta uses the OpenCode port and tested context", () => {
  const result = run("serve", "meta", "--dry-run");
  expect(result.code).toBe(0);
  expect(result.out.replaceAll('"', "").trim()).toBe(
    join(bin, "python") + " -I -B " + join(import.meta.dir, "../serve.py") +
      " serve --host 127.0.0.1 --port 8000 --context 65536 --concurrency 1 --dflash",
  );
});

test("list exposes only Muse profiles", () => {
  const result = run("list");
  expect(result.code).toBe(0);
  expect(result.out.trim().split("\n").map(line => line.split(" ")[0])).toEqual(["meta", "abliterated"]);
});

test("reject invalid model, context, flags and extra arguments", () => {
  for (const args of [
    ["other"],
    ["meta", "--concurrency", "0"],
    ["abliterated", "--concurrency", "1.5"],
    ["meta", "--no-dflash"],
    ["meta", "--model-dir", "/tmp"],
    ["abliterated", "--model-dir", ""],
    ["meta", "-c", "0"],
    ["meta", "-c", "1.3k"],
    ["meta", "-c", "2m"],
    ["abliterated", "--unknown"],
    ["meta", "abliterated"],
  ]) {
    expect(run("serve", ...args, "--dry-run").code).toBe(1);
  }
});

test("Abliterated has its own Muse port and enables DFlash", () => {
  const result = run("serve", "abliterated", "--dry-run");
  expect(result.code).toBe(0);
  expect(result.out.replaceAll('"', "").trim()).toBe(
    join(bin, "python") + " -I -B " + join(import.meta.dir, "../serve.py") +
      " serve --host 127.0.0.1 --port 8002 --context 65536 --concurrency 1 --dflash --config " +
      join(import.meta.dir, "../abliterated.toml") + " --model /test data/glimmer/models/abliterated/model.pte",
  );
});

test("a downloaded folder works without relocating the checkpoint", () => {
  const result = run("serve", "abliterated", "--model-dir", "/custom folder", "--context", "128K", "--no-dflash", "--dry-run");
  expect(result.code).toBe(0);
  expect(result.out).toContain('"/custom folder/model.pte"');
  expect(result.out).toContain("--no-dflash");
  expect(result.out).toContain("131072");
});

test("invalid setup requests fail before installing or downloading", () => {
  for (const args of [["other"], ["meta", "extra"], ["meta", "--dry-run"], ["--context", "1"]]) {
    const result = run("setup", ...args);
    expect(result.code).toBe(1);
    expect(result.error).toContain("glimmer setup");
  }
});

test("both profiles honor the configured context and explicit overrides", () => {
  for (const name of ["meta", "abliterated"]) {
    const configured = withConfig({ context: "128k" }, "serve", name, "--dry-run");
    expect(configured.out.replaceAll('"', "")).toContain("--context 131072");
    const override = withConfig({ context: "128k" }, "serve", name, "--context", "64k", "--dry-run");
    expect(override.out.replaceAll('"', "")).toContain("--context 65536");
    expect(withConfig({ context: "invalid" }, "serve", name, "--dry-run").code).toBe(1);
  }
});

test("both profiles honor configured concurrency and explicit overrides", () => {
  for (const name of ["meta", "abliterated"]) {
    const config = { concurrency: "2" };
    const configured = withConfig(config, "serve", name, "--dry-run");
    expect(configured.out.replaceAll('"', "")).toContain("--concurrency 2");
    const override = withConfig(config, "serve", name, "--concurrency", "1", "--dry-run");
    expect(override.out.replaceAll('"', "")).toContain("--concurrency 1");
    expect(withConfig({ concurrency: "0" }, "serve", name, "--dry-run").code).toBe(1);
  }
});

test("client examples agree with both profiles and the exported ID", async () => {
  const oc = await Bun.file(join(import.meta.dir, "../examples/opencode.json")).json();
  const pi = await Bun.file(join(import.meta.dir, "../examples/pi.json")).json();
  const config = Bun.TOML.parse(await Bun.file(join(import.meta.dir, "../abliterated.toml")).text());
  const models = oc.providers["muse-inference"].models;
  const entries = pi.providers["muse-inference"].models;
  expect(config).toMatchObject({ model_id: "glimmer_1_5_abliterated" });
  expect(Object.keys(models)).toEqual(["glimmer_1_5", "glimmer_1_5_abliterated"]);
  expect(entries).toHaveLength(2);
  for (const [index, id] of Object.keys(models).entries()) {
    const url = run("list").out.split("\n")[index].match(/http:\/\/\S+/)?.[0];
    expect(models[id].settings.baseURL).toBe(url);
    expect(entries[index]).toMatchObject({ id, baseUrl: url });
  }
});
