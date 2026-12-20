// OpenCode 2.6.5 rejects video before its Chat Completions serializer runs.
// Keep one inline clip per session outside the prompt until the local HTTP hook.
import { randomUUID } from "node:crypto";

const limit = 20 * 1024 * 1024;

function encode(source) {
  if (source.type === "bytes" && source.data.byteLength <= limit)
    return Buffer.from(source.data).toString("base64");
  if (source.type === "base64" && Buffer.byteLength(source.data, "base64") <= limit)
    return source.data;
}

// Text-only user parts are concatenated by OpenCode. Mixed media retains an array.
function restore(messages, { marker, data }) {
  for (const message of messages) {
    if (message.role !== "user") continue;
    const parts =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content;
    if (!Array.isArray(parts)) continue;
    const index = parts.findIndex((p) => p.type === "text" && p.text.includes(marker));
    if (index < 0) continue;
    const part = parts[index];
    const [before, after] = part.text.split(marker);
    parts.splice(
      index,
      1,
      ...(before ? [{ ...part, text: before }] : []),
      { type: "video_url", video_url: { url: "data:video/mp4;base64," + data } },
      ...(after ? [{ ...part, text: after }] : []),
    );
    message.content = parts;
    return true;
  }
  return false;
}

// Desktop 2.4 drops MP4s when converting stored attachments to model messages.
// Only restore attachments whose owning user message is in this request.
async function restoreDesktopClips(ctx, event) {
  const messages = new Map(
    event.messages.filter((m) => m.role === "user" && m.id).map((m) => [m.id, m]),
  );
  const stored = await ctx.session.context({ sessionID: event.sessionID });
  for (const item of stored) {
    const message = messages.get(item.id);
    if (
      item.type !== "user" ||
      !message ||
      message.content.some((p) => p.type === "media" && p.media.mediaType === "video/mp4")
    )
      continue;
    const file = item.files?.findLast((f) => f.mime === "video/mp4" && typeof f.data === "string");
    if (file)
      message.content.push({
        type: "media",
        media: { mediaType: file.mime, source: { type: "base64", data: file.data } },
      });
  }
}

export default {
  id: "glimmer-video",
  setup: register,
};

const providerID = "muse-inference";
const endpoints = new Map([
  ["glimmer_1_5", "http://127.0.0.1:8000/v1/chat/completions"],
  ["glimmer_1_5_abliterated", "http://127.0.0.1:8002/v1/chat/completions"],
]);

async function register(ctx) {
  function matches({ model }) {
    return model.providerID === providerID && endpoints.has(model.id);
  }

  // Match Muse's OpenCode launcher. Cache affinity can group parent and child
  // requests, but each conversation and request kind needs its own server state.
  const session = await ctx.session.hook(
    "model.request",
    (event) => {
      event.headers.session_id = `${event.sessionID}:${event.kind}`;
    },
    { providerID },
  );

  const pending = new Map();
  function release(id) {
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }

  const context = await ctx.session.hook(
    "context",
    async (event) => {
      if (!matches(event)) return;
      if (ctx.app.version.startsWith("2.4.")) await restoreDesktopClips(ctx, event);
      const id = event.sessionID;
      release(id);
      let newest = false;
      for (const message of [...event.messages].reverse()) {
        if (message.role !== "user") continue;
        for (let i = message.content.length - 1; i >= 0; i--) {
          const part = message.content[i];
          if (part.type !== "media" || part.media.mediaType !== "video/mp4") continue;
          let text = "[Earlier MP4 omitted: Glimmer plugin sends one video per request.]";
          if (!newest) {
            newest = true;
            const data = encode(part.media.source);
            if (data) {
              text = "[glimmer-video:" + randomUUID() + "]";
              const timer = setTimeout(() => release(id), 60000).unref();
              pending.set(id, { marker: text, data, timer, modelID: event.model.id });
            } else {
              text = "[Cannot read clip. Attach a local MP4 up to 20 MiB.]";
            }
          }
          message.content[i] = { type: "text", text };
        }
      }
    },
    { providerID },
  );

  const http = await ctx.session.hook(
    "http.request",
    async (event) => {
      if (!matches(event) || event.kind !== "primary") return;
      const clip = pending.get(event.sessionID);
      if (!clip || clip.modelID !== event.model.id) return;
      const req = event.request;
      if (req.url !== endpoints.get(clip.modelID) || req.method !== "POST") {
        release(event.sessionID);
        return;
      }
      const body = await req.clone().json();
      if (body.model !== clip.modelID || !restore(body.messages, clip)) return;
      release(event.sessionID);
      const headers = new Headers(req.headers);
      headers.delete("content-length");
      event.request = new Request(req.url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    },
    { providerID },
  );

  return async () => {
    for (const id of pending.keys()) release(id);
    await Promise.all([session.dispose(), context.dispose(), http.dispose()]);
  };
}
