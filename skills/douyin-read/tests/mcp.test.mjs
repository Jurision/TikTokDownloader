import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function run(t, requests) {
  const dir = mkdtempSync(join(tmpdir(), "douyin-read-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(new URL("../scripts/mcp.mjs", import.meta.url), join(dir, "mcp.mjs"));
  writeFileSync(join(dir, "local.mjs"), `
    console.error("loaded");
    export const app = { close() { console.error("closed"); } };
    export const collector = { accountUid: "fixture" };
    export const mcp = async () => ({
      result: { content: [{ text: JSON.stringify({ ok: true, account: "sample" }) }] }
    });
  `);
  const input = requests.map(([method, params], id) =>
    JSON.stringify({ jsonrpc: "2.0", id, method, params })
  ).join("\n") + "\n";
  const child = spawnSync(process.execPath, ["mcp.mjs"], {
    cwd: dir, input, encoding: "utf8", timeout: 10000,
  });
  assert.equal(child.status, 0, child.stderr);
  const replies = child.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(replies.map(r => r.id), requests.map((_, i) => i));
  return [replies.map(r => r.result), child.stderr.trim()];
}

test("discovery and rejected requests leave the collector unloaded", t => {
  const [[init, fallback, ping, list, unknown, invalid], trace] = run(t, [
    ["initialize", { protocolVersion: "2025-11-25" }],
    ["initialize", { protocolVersion: "unknown" }],
    ["ping"], ["tools/list"],
    ["tools/call", { name: "other" }],
    ["tools/call", { name: "favorites", arguments: { limit: 11 } }],
  ]);
  assert.equal(trace, "");
  assert.equal(init.protocolVersion, "2025-11-25");
  assert.equal(fallback.protocolVersion, "2025-06-18");
  assert.deepEqual(ping, {});
  assert.deepEqual(list.tools.map(tool => tool.name), ["status", "favorites", "doubao_shares"]);
  assert.equal(unknown.isError, true);
  assert.equal(invalid.isError, true);
});

test("status reuses a single collector and closes it on EOF", t => {
  const status = ["tools/call", { name: "status" }];
  const [results, trace] = run(t, [status, status]);
  assert.deepEqual(trace.split(/\r?\n/), ["loaded", "closed"]);
  for (const result of results) {
    assert.equal(result.isError, false);
    assert.equal(JSON.parse(result.content[0].text).connected, true);
  }
});
