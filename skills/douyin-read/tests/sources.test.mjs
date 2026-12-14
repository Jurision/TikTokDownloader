import test from "node:test";
import assert from "node:assert/strict";
import { cards, choose, shares, directory } from "../scripts/sources.mjs";

const direct = { threadId: "p", conversationType: 1, peer: { uid: "friend" } };
const group = { threadId: "g", conversationType: 2 };
const video = (senderUid, threadId = "p") => ({
  senderUid, threadId, msgType: 8, createTime: 1000,
  content: JSON.stringify({ itemId: "1".repeat(19), content_title: "demo" }),
});
test("only valid shares from the right conversation and sender", () => {
  const rows = [video("me"), video("friend"), video("other"), video("me", "g"),
    { ...video("me"), msgType: 7 }, { ...video("me"), content: "bad" }];
  assert.deepEqual(cards(rows,direct,"me","both").map(x => x.fromMe), [true,false]);
  assert.equal(cards(rows,direct,"me","sent").length,1);
  assert.equal(cards(rows,direct,"me","received").length,1);
  assert.equal(cards([video("me","g"),video("other","g")],group,"me","sent").length,1);
  assert.equal(cards([video("other","g")],group,"me","received").length,1);
});
test("reject absent and ambiguous names", () => {
  const one = { labels: ["sample"], thread: direct };
  assert.equal(choose([one],"sample"),direct);
  assert.throws(()=>choose([one],"sam"), /not_in_sample/);
  assert.throws(()=>choose([one,one],"sample"), /ambiguous_name/);
});
test("roster match and bounded history", async () => {
  let reads = 0;
  const account = {uid:"me", im:{
    listThreads: async()=>({statusCode:0,threads:[direct,group]}),
    listFriends: async()=>({statusCode:0,friendUids:["friend"],userList:[{uid:"friend",nickname:"sample"}]}),
    getMessages: async()=>({statusCode:0,messages:[video("friend")],hasMore:true,cursor:String(++reads)})
  }};
  const target=choose(await directory(account,"friend",1),"sample");
  const data=await shares(account,target,"received",2);
  assert.equal(reads,2);
  assert.equal(data.items.length,2);
});
