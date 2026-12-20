import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download } from "../setup";

const files = {
  "model.pte": { bytes: 3, sha256: new Bun.CryptoHasher("sha256").update("abc").digest("hex") },
  "pos_embed.bin": { bytes: 3, sha256: new Bun.CryptoHasher("sha256").update("xyz").digest("hex") },
};

test("only verified files are promoted, and existing files are preserved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "glimmer-"));
  try {
    const model = join(dir, "model.pte");
    const sidecar = join(dir, "pos_embed.bin");
    await Bun.write(model + ".part", "abc");
    await Bun.write(sidecar + ".part", "bad");
    await expect(download(dir, files)).rejects.toThrow("SHA-256 mismatch");
    expect(await Bun.file(model).text()).toBe("abc");
    expect(await Bun.file(sidecar).exists()).toBe(false);
    await Bun.write(sidecar + ".part", "xyz");
    await download(dir, files);
    expect(await Bun.file(sidecar).text()).toBe("xyz");
    await Bun.write(model, "bad");
    await expect(download(dir, files)).rejects.toThrow("SHA-256 mismatch");
    expect(await Bun.file(model).text()).toBe("bad");
  } finally {
    await rm(dir, { recursive: true });
  }
});
