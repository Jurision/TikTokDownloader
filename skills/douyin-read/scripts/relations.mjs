import { login } from "./sources.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const origin = "https://www.douyin.com";
const paths = { self: "profile/self/", following: "following/list/" };
async function read(a, kind, params = {}) {
  if (!Object.hasOwn(paths, kind)) throw Error("unsupported");
  const q = a.im.userDirectory.commonParams();
  for (const [key, value] of Object.entries(params)) q.set(key, String(value));
  const r = await a.im.client.requestRaw(
    origin + "/aweme/v1/web/user/" + paths[kind] + "?" + q,
    {
      method: "GET",
      redirect: "error",
      headers: { Referer: origin },
      signal: AbortSignal.timeout(15000),
    },
    false,
  );
  if (!r.ok || !r.data) throw Error("response_unavailable");
  const d = JSON.parse(r.data);
  if (d.status_code !== 0) throw Error("not_available");
  return d;
}
async function self(a) {
  const { user } = await read(a, "self");
  if (!user?.sec_uid || String(user.uid) !== a.uid)
    throw Error("account_mismatch");
  return user;
}
const valid = (x) => typeof x === "string" && /^[1-9]\d*$/.test(x);
export function relation(x) {
  if (![1, 2].includes(x.follow_status)) return "unknown";
  if (x.follower_status === 1) return "mutual";
  if (x.follower_status === 0 && x.follow_status === 1) return "following_only";
  return "unknown";
}
export async function following(
  a,
  user,
  limit,
  fetchPage = read,
  pause = wait,
) {
  const rows = new Map(),
    totals = new Set();
  let pages = 0,
    offset = 0,
    stop = "limit",
    duplicates = 0,
    invalid = 0,
    conflicts = 0,
    total = null;
  const max_time = Math.floor(Date.now() / 1000);
  while (pages < limit) {
    let d;
    try {
      d = await fetchPage(a, "following", {
        user_id: a.uid,
        sec_user_id: user.sec_uid,
        offset,
        max_time,
        min_time: 0,
        count: 20,
        source_type: 4,
      });
    } catch {
      stop = "unavailable";
      break;
    }
    if (String(d.myself_user_id) !== a.uid) throw Error("identity_unverified");
    if (!Array.isArray(d.followings)) {
      stop = "invalid_page";
      break;
    }
    pages++;
    if (total === null) total = d.total;
    totals.add(d.total);
    const before = rows.size;
    for (const x of d.followings) {
      if (!valid(x.uid) || x.uid === a.uid) {
        invalid++;
        continue;
      }
      const row = {
        uid: x.uid,
        name: x.nickname || "",
        remark: x.remark_name || "",
        relation: relation(x),
        secUid: x.sec_uid,
      };
      if (rows.has(x.uid)) {
        duplicates++;
        if (rows.get(x.uid).relation !== row.relation) conflicts++;
      }
      rows.set(x.uid, row);
    }
    if ([0, false].includes(d.has_more)) {
      stop = "end";
      break;
    }
    if (
      ![1, true].includes(d.has_more) ||
      rows.size === before ||
      !Number.isSafeInteger(d.offset) ||
      d.offset <= offset
    ) {
      stop = "stalled";
      break;
    }
    offset = d.offset;
    if (pages < limit) await pause(650);
  }
  return {
    rows,
    pages,
    stop,
    total,
    totals: [...totals],
    duplicates,
    invalid,
    conflicts,
  };
}
export async function friends(a, limit, pause = wait) {
  let cursor,
    ids = new Set(),
    pages = 0,
    stop = "limit";
  const profiles = new Map(),
    seen = new Set();
  while (pages < limit) {
    let page;
    try {
      page = await a.im.listFriends({ count: 100, cursor });
    } catch {
      stop = "unavailable";
      break;
    }
    if (page.statusCode !== 0) {
      stop = "unavailable";
      break;
    }
    pages++;
    for (const p of page.userList) if (valid(p.uid)) profiles.set(p.uid, p);
    ids = new Set(
      [...page.friendUids, ...(page.closeFriendUids || [])].filter(valid),
    );
    if (!page.hasMore) {
      stop = "end";
      break;
    }
    if (!page.cursor || seen.has(page.cursor)) {
      stop = "stalled";
      break;
    }
    cursor = page.cursor;
    seen.add(cursor);
    if (pages < limit) await pause(650);
  }
  return {
    ids,
    pages,
    stop,
    profiles,
    matched: [...ids].filter((k) => profiles.has(k)).length,
  };
}
// Independently sample disagreements. Never substitute the IM roster for the follow flags.
async function compare(a, f, roster) {
  const keys = new Set([...roster.ids, ...f.rows.keys()]);
  const mismatches = [...keys].filter(
    (id) => roster.ids.has(id) !== (f.rows.get(id)?.relation === "mutual"),
  );
  const check = { checked: 0, mutual: 0, followingOnly: 0, other: 0 };
  for (const id of mismatches.slice(0, 6)) {
    const sec = roster.profiles.get(id)?.secUid || f.rows.get(id)?.secUid;
    if (!sec) continue;
    await wait(500);
    try {
      const p = await a.im.getUserProfile(sec);
      if (!p || p.uid !== id) continue;
      const r = relation({
        follow_status: p.followStatus,
        follower_status: p.followerStatus,
      });
      check.checked++;
      if (r === "mutual") check.mutual++;
      else if (r === "following_only") check.followingOnly++;
      else check.other++;
    } catch {
      break;
    }
  }
  return check;
}
export function summary(user, after, f, roster) {
  const items = [...f.rows.values()];
  const mutual = items.filter((r) => r.relation === "mutual");
  const single = items.filter((r) => r.relation === "following_only").length;
  const unknown = items.length - mutual.length - single;
  const complete =
    f.stop === "end" &&
    f.totals.length === 1 &&
    f.total === items.length &&
    user.following_count === f.total &&
    after.following_count === f.total &&
    !f.invalid &&
    !f.conflicts;
  const result = {
    following: {
      profile: user.following_count,
      after: after.following_count,
      totals: f.totals,
      unique: items.length,
      pages: f.pages,
      stop: f.stop,
      duplicates: f.duplicates,
      invalid: f.invalid,
      conflicts: f.conflicts,
      complete,
    },
    mutual: {
      profile: user.friend_count,
      after: after.friend_count,
      confirmed: mutual.length,
      complete: false,
    },
    followingOnly: single,
    unknown,
    followers: { profile: after.follower_count, complete: false },
  };
  if (roster) {
    const overlap = mutual.filter((r) => roster.ids.has(r.uid)).length;
    result.roster = {
      pages: roster.pages,
      stop: roster.stop,
      ids: roster.ids.size,
      matched: roster.matched,
      overlap,
      onlyRoster: roster.ids.size - overlap,
      onlyMutual: mutual.length - overlap,
    };
    result.mutual.complete =
      complete &&
      !unknown &&
      user.friend_count === mutual.length &&
      after.friend_count === mutual.length &&
      roster.stop === "end" &&
      overlap === roster.ids.size &&
      overlap === mutual.length;
  }
  return result;
}
async function main() {
  const opts = JSON.parse(
    await new Promise((resolve) => {
      let raw = "";
      process.stdin
        .setEncoding("utf8")
        .on("data", (v) => (raw += v))
        .on("end", () => resolve(raw));
    }),
  );
  const a = await login();
  const user = await self(a);
  if (opts.mode === "counts")
    return {
      following: user.following_count,
      friends: user.friend_count,
      followers: user.follower_count,
    };
  const limit = opts.full
    ? Math.min(120, Math.ceil(user.following_count / 20) + 5)
    : 1;
  const result = await following(a, user, limit);
  const roster =
    opts.checkRoster && result.stop === "end" ? await friends(a, 20) : null;
  const after = opts.full ? await self(a) : user;
  const status = summary(user, after, result, roster);
  if (roster?.stop === "end")
    status.roster.disagreementSample = await compare(a, result, roster);
  if (opts.list) {
    status.items = [...result.rows.values()]
      .filter(
        (row) =>
          (opts.mode === "following" || opts.mode === row.relation) &&
          (!opts.name || row.name === opts.name || row.remark === opts.name),
      )
      .map(({ name, remark, relation }) => ({ name, remark, relation }));
  }
  return status;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  setTimeout(() => process.exit(2), 300000);
  main()
    .then((data) =>
      process.stdout.write(
        "RESULT " + JSON.stringify({ ok: true, ...data }) + "\n",
        () => process.exit(0),
      ),
    )
    .catch(() =>
      process.stdout.write('RESULT {"ok":false,"code":"read_failed"}\n', () =>
        process.exit(1),
      ),
    );
}
