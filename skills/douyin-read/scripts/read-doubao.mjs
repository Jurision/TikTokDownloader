import { createClient, configureLogger } from "douyin-im";
import { accountName, imDirectory } from "./runtime.mjs";
const expected = accountName();
configureLogger({ level: "error", color: false });
const c = createClient({ dataDir: imDirectory, localState: false });
function finish(result) {
  process.stdout.write("RESULT " + JSON.stringify(result) + "\n", () =>
    process.exit(result.ok ? 0 : 1),
  );
}
const fail = (code) => finish({ ok: false, code });
setTimeout(() => fail("timeout"), 30000);
if (c.accounts.length !== 1) fail("check-account-count");
else {
  for (const k of ["verification", "sms", "voice", "qrcode", "error"])
    c.on("system.login." + k, () => fail(k));
  try {
    await c.login();
    const a = c.accounts[0];
    if (a.nickname !== expected || !a.uid) throw Error("mismatch");
    let cursor, found;
    for (let i = 0; i < 2; i++) {
      const response = await a.im.listThreads({ count: 30, cursor });
      if (response.statusCode !== 0) throw Error("listing");
      for (const t of response.threads.filter(
        (t) => t.conversationType === 1 && t.peer.secUid,
      )) {
        const p = await a.im.getUserProfile(t.peer.secUid);
        if (p?.nickname === "豆包" && p.uid === t.peer.uid) {
          found = t;
          break;
        }
      }
      if (found || !response.hasMore || cursor === response.cursor) break;
      cursor = response.cursor;
    }
    if (!found) throw Error("no-exact-match");
    const { threadId, conversationShortId, conversationType, inboxType } =
      found;
    const r = await a.im.getMessages({
      threadId,
      conversationShortId,
      conversationType,
      inboxType,
      count: 12,
    });
    if (r.statusCode !== 0) throw Error("history");
    const items = [];
    for (const m of r.messages
      .filter(
        (m) =>
          m.threadId === threadId && m.senderUid === a.uid && m.msgType === 8,
      )
      .sort((a, b) => b.createTime - a.createTime)) {
      let x;
      try {
        x = JSON.parse(m.content);
      } catch {
        continue;
      }
      if (typeof x.itemId !== "string" || !/^\d{15,22}$/.test(x.itemId))
        continue;
      items.push({
        videoId: x.itemId,
        author: String(x.content_name ?? "").slice(0, 36),
        title: String(x.content_title ?? "").slice(0, 80),
        sent: new Date(m.createTime).toISOString(),
        fromMe: true,
      });
    }
    finish({
      ok: true,
      conversation: "豆包",
      sample: r.messages.length,
      items: items.slice(0, Number(process.argv[2]) || 2),
    });
  } catch (e) {
    fail(
      ["mismatch", "listing", "history", "no-exact-match"].includes(e.message)
        ? e.message
        : "sdk-error",
    );
  }
}
