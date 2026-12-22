import { createInterface } from "node:readline";

const supported = new Set(["2025-11-25", "2025-06-18", "2025-03-26"]);
let backend;
const spec = {
  status: "DouyinDataReview local account and permissions. No browser.",
  favorites: "Read the first page of personal Douyin favorites, no sync.",
  doubao_shares:
    "Latest outgoing video cards from the exact Doubao conversation, limited to one page. No text messages.",
};
const tools = Object.entries(spec).map(([name, description]) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties:
      name === "status"
        ? {}
        : { limit: { type: "integer", minimum: 1, maximum: 10 } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}));
const output = (x) => process.stdout.write(JSON.stringify(x) + "\n");
async function read(name, args) {
  if (!Object.hasOwn(spec, name)) throw Error("not_allowed");
  const limit = args.limit ?? 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10)
    throw Error("invalid_limit");
  // The stdio loop is serial. Only validated tools need the desktop collector.
  backend ??= await import("./local.mjs");
  const { collector, mcp } = backend;
  if (name === "status") {
    const r = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "app_overview", arguments: {} },
    });
    const v = JSON.parse(r.result.content[0].text);
    return {
      ok: v.ok,
      account: v.account,
      connected: !!collector.accountUid,
      permissions: v.readPermissions,
      source: "desktop",
      browser: false,
    };
  }
  if (!collector.accountUid) throw Error("desktop_not_connected");
  const { reviewModule, accountName } = await import("./runtime.mjs");
  const status = await read("status", {});
  if (
    !status.connected ||
    status.account !== accountName() ||
    collector.accountMismatch
  )
    throw Error("account_mismatch");
  const signal = AbortSignal.timeout(45000);
  if (name === "favorites") {
    collector.assertReadPermission("videos");
    const { matchDouyinEndpoint, normalizeDouyinResponse } =
      await reviewModule("normalizer");
    const { DIRECT_FAVORITE_ENDPOINT } = await reviewModule("directHistory");
    const api = await collector.ensureDirectApi({ history: true, signal });
    let items = [];
    await api.collectRecordPages(
      "favorite_videos",
      async (payload) => {
        const { records } = normalizeDouyinResponse(
          matchDouyinEndpoint(DIRECT_FAVORITE_ENDPOINT),
          payload,
        );
        items = records
          .slice(0, limit)
          .map(({ videoId, title, author, occurredAt }) => ({
            videoId,
            title,
            author,
            occurredAt,
          }));
        return false;
      },
      { signal },
    );
    return { ok: true, items, partial: true };
  }
  collector.assertReadPermission("chat");
  const api = await collector.ensureDirectApi({ security: true, signal });
  const { DirectChatClient } = await reviewModule("directChat");
  const client = new DirectChatClient(api);
  const hits = () =>
    [...client.conversations.values()].filter(
      (c) => c.type === 1 && c.name === "豆包",
    );
  const stop = Error("stop");
  try {
    try {
      await client.initialize({
        signal,
        onProgress: ({ pages }) => {
          if (hits().length || pages >= 2) throw stop;
        },
      });
    } catch (e) {
      if (e !== stop) throw e;
    }
    const matches = hits();
    if (matches.length !== 1)
      throw Error(
        matches.length ? "ambiguous_doubao" : "doubao_not_in_recent_pages",
      );
    const c = matches[0];
    const { pageMessages } = await client.messages(
      { conversationId: c.id },
      { signal },
    );
    const items = pageMessages
      .filter(
        (x) =>
          x.conversationId === c.id &&
          String(x.senderId) === String(collector.accountUid) &&
          x.type === "share" &&
          x.share,
      )
      .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))
      .slice(0, limit)
      .map((m) => {
        const s = m.share;
        const id = s.url?.match(/\/(?:video|note)\/(\d+)/)?.[1] ?? null;
        return {
          sentAt: m.sentAt,
          fromMe: true,
          title: s.title,
          author: s.author,
          videoId: id,
          url: id ? "https://www.douyin.com/video/" + id : null,
        };
      });
    return { ok: true, conversation: c.name, items, partial: true };
  } finally {
    await client.close();
  }
}
for await (const line of createInterface({ input: process.stdin })) {
  let q;
  try {
    q = JSON.parse(line);
  } catch {
    continue;
  }
  if (q?.id == null) continue;
  const reply = (result) => output({ jsonrpc: "2.0", id: q.id, result });
  try {
    if (q.method === "initialize") {
      const asked = q.params?.protocolVersion;
      reply({
        protocolVersion: supported.has(asked) ? asked : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "douyin-read", version: "1" },
      });
      continue;
    }
    if (q.method === "ping") {
      reply({});
      continue;
    }
    if (q.method === "tools/list") {
      reply({ tools });
      continue;
    }
    if (q.method !== "tools/call") {
      output({
        jsonrpc: "2.0",
        id: q.id,
        error: { code: -32601, message: "Unsupported" },
      });
      continue;
    }
    const v = await read(q.params.name, q.params.arguments || {});
    reply({
      content: [{ type: "text", text: JSON.stringify(v) }],
      isError: false,
    });
  } catch (e) {
    let code = e.code ?? e.message;
    if (!/^[a-z_0-9]{1,65}$/i.test(code)) code = "read_failed";
    reply({
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ ok: false, code }) }],
    });
  }
}
if (backend) {
  await backend.app.close();
  process.exit(0);
}
