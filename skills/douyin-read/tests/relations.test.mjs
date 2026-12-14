import assert from "node:assert/strict";
import test from "node:test";
import {
  following,
  friends,
  relation,
  summary,
} from "../scripts/relations.mjs";

const me = { uid: "9" };
const profile = { following_count: 2, friend_count: 1, follower_count: 7 };
const first = { uid: "1", follow_status: 2, follower_status: 1 };
const second = { uid: "2", follow_status: 1, follower_status: 0 };
const pause = async () => {};
const page = (rows, offset, more, total = 2) => ({
  myself_user_id: me.uid,
  followings: rows,
  offset,
  has_more: more,
  total,
});
async function scan(...pages) {
  return following(me, profile, 5, async () => pages.shift(), pause);
}

test("do not infer a relationship from a single flag", () => {
  assert.equal(relation(first), "mutual");
  assert.equal(relation(second), "following_only");
  assert.equal(relation({ ...first, follower_status: 0 }), "unknown");
  assert.equal(relation({ ...first, follow_status: 4 }), "unknown");
  assert.equal(relation({ follow_status: 2 }), "unknown");
});
test("only complete when both counts and sets reconcile", async () => {
  const f = await scan(page([first], 1, true), page([second], 2, false));
  const roster = { stop: "end", ids: new Set(["1"]) };
  const s = summary(profile, profile, f, roster);
  assert.equal(s.following.complete, true);
  assert.equal(s.mutual.complete, true);
  assert.equal(s.followers.complete, false);
  assert.equal(
    summary(profile, profile, f, { ...roster, ids: new Set(["2"]) }).mutual
      .complete,
    false,
  );
  assert.equal(
    summary(profile, { ...profile, following_count: 1 }, f, roster).following
      .complete,
    false,
  );
  assert.ok(!JSON.stringify(s).includes("uid"));
});
test("stop on repeated page, reject a different account", async () => {
  const f = await scan(page([first], 1, true), page([first], 1, true));
  assert.equal(f.stop, "stalled");
  assert.equal(f.duplicates, 1);
  await assert.rejects(
    scan({ ...page([first], 1, false), myself_user_id: "8" }),
    /identity_unverified/,
  );
});
test("changing total does not discard pages or certify coverage", async () => {
  const f = await scan(page([first], 1, true), page([second], 2, false, 3));
  assert.equal(f.rows.size, 2);
  assert.equal(summary(profile, profile, f).following.complete, false);
});
test("friend roster uses final membership with profiles from all pages", async () => {
  const pages = [
    {
      statusCode: 0,
      friendUids: ["1", "3"],
      userList: [{ uid: "1" }],
      cursor: "1",
      hasMore: true,
    },
    {
      statusCode: 0,
      friendUids: ["2"],
      closeFriendUids: ["1", "2"],
      userList: [{ uid: "2" }],
      hasMore: false,
    },
  ];
  const r = await friends(
    { im: { listFriends: async () => pages.shift() } },
    5,
    pause,
  );
  assert.equal(r.matched, 2);
  assert.equal(r.ids.has("3"), false);
});
