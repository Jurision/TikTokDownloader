import { join, resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { homedir } from "node:os";
const home = resolve(process.env.DY_HOME || join(homedir(), ".douyin-read"));
const folder = dirname(fileURLToPath(import.meta.url));
const load = (p) => import(pathToFileURL(p).href);
function expected() {
  const name = process.env.DY_ACCOUNT?.trim();
  if (!name) throw Error("account_required");
  return name;
}
export async function login() {
  const sdk = process.env.DY_IM_MODULE
    ? await load(join(process.env.DY_IM_MODULE, "lib", "index.js"))
    : await import("douyin-im");
  sdk.configureLogger({ level: "error", color: false });
  const c = sdk.createClient({
    dataDir: process.env.DY_IM_STATE || join(home, "im"),
    localState: false,
  });
  if (c.accounts.length !== 1) throw Error("account_count");
  for (const event of ["verification", "sms", "voice", "qrcode", "error"])
    c.on("system.login." + event, () =>
      finish({ ok: false, code: "login_required" }),
    );
  await c.login();
  const a = c.accounts[0];
  if (!a.uid || a.nickname !== expected()) throw Error("account_mismatch");
  return a;
}
function check(response) {
  if (response.statusCode !== 0) throw Error("read_failed");
  return response;
}
export function choose(candidates, name) {
  const matches = candidates.filter((x) => x.labels.includes(name));
  if (matches.length !== 1)
    throw Error(matches.length ? "ambiguous_name" : "not_in_sample");
  return matches[0].thread;
}
export async function directory(a, kind, pages) {
  const threads = new Map(),
    groups = new Map();
  let cursor;
  for (let i = 0; i < pages; i++) {
    const r = check(await a.im.listThreads({ count: 30, cursor }));
    for (const t of r.threads)
      if (!threads.has(t.threadId)) threads.set(t.threadId, t);
    for (const c of r.conversations || [])
      if (c.isGroup) groups.set(c.conversationId, c);
    if (!r.hasMore || !r.cursor || r.cursor === cursor) break;
    cursor = r.cursor;
  }
  const candidates = [];
  if (kind === "group") {
    const g = check(await a.im.listConversations({ count: 50 }));
    for (const c of g.conversations)
      if (c.isGroup && c.name) groups.set(c.conversationId, c);
    for (const [id, c] of groups) {
      if (
        !id ||
        !c.name ||
        c.conversationType !== 2 ||
        c.isParticipant === false
      )
        continue;
      const t = threads.get(id);
      if (t && t.conversationType !== 2) continue;
      candidates.push({
        labels: [c.name],
        thread: t || {
          threadId: id,
          conversationType: 2,
          conversationShortId: c.conversationShortId || id,
          inboxType: c.inboxType,
        },
      });
    }
  } else if (kind === "friend") {
    const f = check(await a.im.listFriends({ count: 50 }));
    const friends = new Set(f.friendUids);
    const profiles = new Map(f.userList.map((p) => [p.uid, p]));
    let lookedUp = 0;
    for (const t of threads.values()) {
      if (t.conversationType !== 1 || !t.peer?.uid || !friends.has(t.peer.uid))
        continue;
      let p = profiles.get(t.peer.uid);
      if (!p && t.peer.secUid && lookedUp++ < 12)
        p = await a.im.getUserProfile(t.peer.secUid);
      if (!p || p.uid !== t.peer.uid) continue;
      const labels = [p.remark, p.nickname, t.peer.nickname].filter(Boolean);
      if (labels.length) candidates.push({ labels, thread: t });
    }
  } else throw Error("invalid_source");
  return candidates;
}
export function cards(messages, t, me, direction) {
  const items = [];
  for (const m of messages) {
    if (m.threadId !== t.threadId || m.msgType !== 8 || !m.senderUid) continue;
    const fromMe = m.senderUid === me;
    if (t.conversationType === 1 && !fromMe && m.senderUid !== t.peer.uid)
      continue;
    if (direction !== "both" && fromMe !== (direction === "sent")) continue;
    let x;
    try {
      x = JSON.parse(m.content);
    } catch {
      continue;
    }
    if (
      typeof x?.itemId !== "string" ||
      !/^\d{15,22}$/.test(x.itemId) ||
      !Number.isFinite(m.createTime)
    )
      continue;
    items.push({
      videoId: x.itemId,
      author: String(x.content_name ?? "").slice(0, 60),
      title: String(x.content_title ?? "").slice(0, 200),
      fromMe,
      sent: new Date(m.createTime).toISOString(),
    });
  }
  return items;
}
export async function shares(a, t, direction, pages) {
  const { threadId, conversationShortId, conversationType, inboxType } = t;
  const items = [];
  let cursor,
    sampled = 0;
  for (let i = 0; i < pages; i++) {
    const r = check(
      await a.im.getMessages({
        threadId,
        conversationShortId,
        conversationType,
        inboxType,
        count: 30,
        cursor,
      }),
    );
    sampled += r.messages.length;
    items.push(...cards(r.messages, t, a.uid, direction));
    if (!r.hasMore || !r.cursor || r.cursor === cursor) break;
    cursor = r.cursor;
  }
  items.sort((x, y) => y.sent.localeCompare(x.sent));
  return { items, sampled };
}
async function review(source, name, pages) {
  const { app, collector, mcp } = await load(
    process.env.DY_REVIEW_BRIDGE || join(folder, "local.mjs"),
  );
  try {
    const r = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "app_overview", arguments: {} },
    });
    const status = JSON.parse(r.result.content[0].text);
    if (
      !collector.accountUid ||
      collector.accountMismatch ||
      status.account !== expected()
    )
      throw Error("account_mismatch");
    collector.assertReadPermission("videos");
    const root = join(
      process.env.DY_REVIEW_ROOT || join(home, "DouyinDataReview"),
      "collector",
    );
    const signal = AbortSignal.timeout(40000);
    if (source === "search") {
      if (!name?.trim() || name.length > 100) throw Error("invalid_keyword");
      const { DirectExplorer } = await load(join(root, "directExplorer.mjs"));
      const explorer = new DirectExplorer(null, (opts) => collector.ensureDirectApi(opts));
      let page;
      for (let i = 0; i < pages; i++) {
        page = await explorer.read(
          { kind: "videos", query: name, sessionId: page?.sessionId },
          { signal },
        );
        if (!page.hasMore || !page.sessionId) break;
      }
      if (!page?.items?.length) throw Error("no_verified_search_results");
      const items = page.items.filter((r) => r.mediaType === "video").map(
        ({ videoId, title, author, publishedAt, durationSeconds, stats }) =>
          ({ videoId, title, author, publishedAt, durationSeconds, stats }),
      );
      return {items, sampled: page.items.length};
    }
    const { matchDouyinEndpoint, normalizeDouyinResponse } = await load(
      join(root, "normalizer.mjs"),
    );
    const { DIRECT_LIKED_ENDPOINT } = await load(
      join(root, "directHistory.mjs"),
    );
    const api = await collector.ensureDirectApi({ history: true, signal });
    const items = [];
    let seen = 0;
    await api.collectRecordPages(
      "liked_videos",
      async (payload) => {
        const { records } = normalizeDouyinResponse(
          matchDouyinEndpoint(DIRECT_LIKED_ENDPOINT),
          payload,
        );
        for (const { videoId, title, author, occurredAt, mediaType, durationSeconds } of records)
          if (mediaType === "video")
            items.push({ videoId, title, author, occurredAt, durationSeconds });
        return ++seen < pages;
      },
      { signal },
    );
    return { items, sampled: items.length };
  } finally {
    await app.close();
  }
}
function finish(result) {
  process.stdout.write("RESULT " + JSON.stringify(result) + "\n", () =>
    process.exit(result.ok ? 0 : 1),
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  setTimeout(() => finish({ ok: false, code: "timeout" }), 60000);
  try {
    const { source, name, direction, pages, directoryPages } = JSON.parse(
      await new Promise((resolve, reject) => {
        let input = "";
        process.stdin
          .setEncoding("utf8")
          .on("data", (v) => (input += v))
          .on("end", () => resolve(input))
          .on("error", reject);
      }),
    );
    if (
      ![pages, directoryPages].every(
        (n) => Number.isInteger(n) && n >= 1 && n <= 5,
      )
    )
      throw Error("invalid_limit");
    let data;
    if (source === "likes" || source === "search") data = await review(source, name, pages);
    else {
      if (
        !name ||
        !["sent", "received", "both"].includes(direction) ||
        !["group", "friend"].includes(source)
      )
        throw Error("invalid_query");
      const a = await login();
      const t = choose(await directory(a, source, directoryPages), name);
      data = await shares(a, t, direction, pages);
    }
    finish({ ok: true, ...data });
  } catch (e) {
    finish({
      ok: false,
      code: /^[a-z_]{1,40}$/.test(e.message) ? e.message : "source_unavailable",
    });
  }
}
