import { describe, expect, test } from "bun:test";
import plugin from "../opencode.js";

describe.each([
  ["muse-inference", "glimmer_1_5", 8000, 8002],
  ["muse-inference", "glimmer_1_5_abliterated", 8002, 8000],
] as const)("%s/%s", (providerID, id, port, otherPort) => {
  const model: { providerID: string; id: string } = { providerID, id };
  const local = `http://127.0.0.1:${port}/v1/chat/completions`;
  const otherEndpoint = `http://127.0.0.1:${otherPort}/v1/chat/completions`;
  const clip = (data: string) => ({
    type: "media",
    media: { mediaType: "video/mp4", source: { type: "base64", data } },
  });
  const image = { type: "image_url", image_url: { url: "data:image/png;base64,Yg==" } };

  async function setup(version = "2.6.5", stored: unknown[] = []) {
    const hooks: Record<string, Function> = {};
    const dispose = await plugin.setup({
      app: { version },
      session: {
        async context({ sessionID }: { sessionID: string }) {
          expect(version).toBe("2.4.1");
          expect(sessionID).toBe("a");
          return stored;
        },
        hook(name: string, fn: Function, scope: { providerID: string }) {
          if (scope.providerID !== model.providerID) return { dispose() {} };
          hooks[name] = fn;
          return { dispose() {} };
        },
      },
    });
    async function prepare(content: any[], sessionID = "a", ref = model) {
      await hooks.context({
        model: ref,
        sessionID,
        messages: [{ id: "visible", role: "user", content }],
      });
      return content;
    }
    async function send(
      content: unknown,
      sessionID = "a",
      url = local,
      kind = "primary",
      id = model.id,
      ref = model,
    ) {
      const request = new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test": "kept" },
        body: JSON.stringify({ model: id, messages: [{ role: "user", content }] }),
      });
      const event = { request, sessionID, kind, model: ref };
      await hooks["http.request"](event);
      expect(event.request.headers.get("x-test")).toBe("kept");
      return (await event.request.json()).messages[0].content;
    }
    return { prepare, send, dispose, request: hooks["model.request"] };
  }

  test("reuses primary state but isolates child, title and compaction requests", async () => {
    const { request, dispose } = await setup();
    for (const [sessionID, kind] of [
      ["a", "primary"], ["a", "title"], ["a", "compaction"], ["child", "primary"], ["a", "primary"],
    ]) {
      const headers: Record<string, string> = { "x-session-affinity": "a" };
      await request({ model, sessionID, kind, headers });
      expect(headers).toEqual({ "x-session-affinity": "a", session_id: `${sessionID}:${kind}` });
    }
    await dispose();
  });

  test("round trips a clip once, even after OpenCode joins adjacent text", async () => {
    const { prepare, send } = await setup();
    const [tag] = await prepare([clip("YQ==")]);
    expect(tag.text).not.toContain("YQ==");
    expect(await send("before" + tag.text + "after")).toEqual([
      { type: "text", text: "before" },
      { type: "video_url", video_url: { url: "data:video/mp4;base64,YQ==" } },
      { type: "text", text: "after" },
    ]);
    expect(await send(tag.text)).toBe(tag.text);
  });

  test("uses the newest MP4, preserving image and text parts", async () => {
    const { prepare, send } = await setup();
    const [old, latest] = await prepare([
      clip("YQ=="),
      {
        type: "media",
        media: { mediaType: "video/mp4", source: { type: "bytes", data: new Uint8Array([99]) } },
      },
    ]);
    expect(old.text).toContain("omitted");
    const result = await send([old, image, latest]);
    expect(result).toEqual([
      old,
      image,
      { type: "video_url", video_url: { url: "data:video/mp4;base64,Yw==" } },
    ]);
  });

  test("scopes clips to the primary local request, session and model", async () => {
    const { prepare, send, dispose } = await setup();
    for (const ref of [
      { ...model, id: "other" },
      { ...model, providerID: "other" },
    ])
      expect(await prepare([clip("YQ==")], "a", ref)).toEqual([clip("YQ==")]);
    const [tag] = await prepare([clip("YQ==")]);
    const [other] = await prepare([clip("Yg==")], "b");
    expect(await send(tag.text, "b")).toBe(tag.text);
    expect(await send(tag.text, "a", local, "title")).toBe(tag.text);
    expect(await send(tag.text, "a", local, "primary", "other")).toBe(tag.text);
    expect(await send(tag.text, "a", otherEndpoint)).toBe(tag.text);
    expect(await send(tag.text)).toBe(tag.text);
    await dispose();
    expect(await send(other.text, "b")).toBe(other.text);
  });

  test("switching Glimmer models cannot consume the first model's pending clip", async () => {
    const { prepare, send, dispose } = await setup();
    const sibling = { providerID, id: port === 8000 ? "glimmer_1_5_abliterated" : "glimmer_1_5" };
    const [tag] = await prepare([clip("YQ==")]);
    expect(await send(tag.text, "a", otherEndpoint, "primary", sibling.id, sibling)).toBe(tag.text);
    expect(await send(tag.text)).toEqual([{ type: "video_url", video_url: { url: "data:video/mp4;base64,YQ==" } }]);
    await dispose();
  });

  test("leaves images alone and declines remote or oversized video", async () => {
    const { prepare, send } = await setup();
    const png = { type: "media", media: { mediaType: "image/png" } };
    expect(await prepare([png])).toEqual([png]);
    expect(await send([image])).toEqual([image]);
    for (const source of [
      { type: "url", url: "https://example.com/test.mp4" },
      { type: "bytes", data: new Uint8Array(20 * 1024 ** 2 + 1) },
    ]) {
      const [part] = await prepare([{ type: "media", media: { mediaType: "video/mp4", source } }]);
      expect(part.text).toContain("Cannot read");
    }
  });

  test("a later turn replaces unsent media without reusing the old marker", async () => {
    const { prepare, send } = await setup();
    const [old] = await prepare([clip("YQ==")]);
    const [current] = await prepare([clip("Yg==")]);
    expect(await send(old.text)).toBe(old.text);
    expect(await send(current.text)).toEqual([
      { type: "video_url", video_url: { url: "data:video/mp4;base64,Yg==" } },
    ]);
  });

  test("Desktop 2.4 recovers only the matching user attachment from this session", async () => {
    const file = (data: string) => ({ mime: "video/mp4", data });
    const { prepare, send } = await setup("2.4.1", [
      { type: "user", id: "visible", files: [file("YQ=="), file("Yg==")] },
      { type: "user", id: "outside", files: [file("Yw==")] },
      { type: "assistant", id: "visible", files: [file("ZA==")] },
    ]);
    const [text, tag] = await prepare([{ type: "text", text: "Watch" }]);
    expect(await send(text.text + tag.text)).toEqual([
      text,
      { type: "video_url", video_url: { url: "data:video/mp4;base64,Yg==" } },
    ]);
    const [only] = await prepare([clip("ZQ==")]);
    expect(await send(only.text)).toEqual([
      { type: "video_url", video_url: { url: "data:video/mp4;base64,ZQ==" } },
    ]);
  });

  test("Desktop leaves a turn without a matching attachment unchanged", async () => {
    const { prepare } = await setup("2.4.1", [
      { type: "user", id: "not-in-request", files: [{ mime: "video/mp4", data: "Yw==" }] },
    ]);
    const text = { type: "text", text: "Hello" };
    expect(await prepare([text])).toEqual([text]);
  });
});
