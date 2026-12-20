import { expect, test } from "bun:test";
import { join } from "node:path";

function run(...args: string[]) {
  const result = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../glimmer.ts"), ...args],
    {
      env: { ...process.env, XDG_DATA_HOME: "/test data" },
    },
  );
  return { code: result.exitCode, out: result.stdout.toString(), error: result.stderr.toString() };
}

test("Meta uses the OpenCode port and tested context", () => {
  const result = run("serve", "meta", "--dry-run");
  expect(result.code).toBe(0);
  expect(result.out.replaceAll('"', "").trim()).toBe(
    "muse-inference serve --host 127.0.0.1 --port 8000 --context 65536",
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
    "muse-inference serve --host 127.0.0.1 --port 8002 --context 65536 --model /test data/glimmer/models/abliterated/model.pte --concurrency 4 --dflash",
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
