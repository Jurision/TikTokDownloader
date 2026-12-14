import {
  accountName,
  reviewDirectory,
  reviewModule,
  reviewRoot,
} from "./runtime.mjs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { readFile } from "node:fs/promises";
const deny = async () => {
  throw new Error("Browser disabled");
};
const { chromium } = createRequire(
  resolve(reviewRoot, "collector", "server.mjs"),
)("playwright-core");
for (const name of [
  "launch",
  "launchPersistentContext",
  "connect",
  "connectOverCDP",
  "launchServer",
])
  chromium[name] = deny;
console.log = console.info = console.debug = console.warn = () => {};
const { startCollectorServer } = await reviewModule("server");
const { DouyinCollector } = await reviewModule("douyinCollector");
const dataDirectory = reviewDirectory;
export let collector;
const init = DouyinCollector.prototype.initialize;
DouyinCollector.prototype.initialize = async function (...args) {
  const r = await init.apply(this, args);
  collector = this;
  return r;
};
export const app = await startCollectorServer({
  dataDirectory,
  lan: false,
  port: 0,
  browserSources: [],
  browserConnector: deny,
  usageBrowserConnector: deny,
  usageBrowserDiscovery: async () => [],
  bilibiliEnabled: false,
  kuaishouEnabled: false,
});
let token;
export async function api(path, body) {
  if (!token && path != "/v1/pair")
    token = (await api("/v1/pair", { code: app.getPairingCode() })).token;
  const res = await fetch(app.baseUrl + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(35000),
  });
  const result = await res.json();
  if (!res.ok)
    throw Error(
      path +
        " " +
        res.status +
        " " +
        String(result.error || result.code).slice(0, 70),
    );
  return result;
}
for (let i = 0; i < 40; i++) {
  try {
    if ((await readFile(resolve(dataDirectory, "mcp-token"))).length >= 32)
      break;
  } catch {}
  await new Promise((r) => setTimeout(r, 50));
}
export async function mcp(payload) {
  const key = (
    await readFile(resolve(dataDirectory, "mcp-token"), "utf8")
  ).trim();
  const r = await fetch(app.baseUrl + "/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw Error("MCP HTTP " + r.status);
  return r.status === 202 || r.status === 204 ? null : r.json();
}
export async function setup() {
  accountName();
  const { candidate: c } = await api("/v1/browser/connect", {
    browser: "desktop",
  });
  if (c.browser !== "desktop" || c.nickname !== accountName())
    throw Error("Account not matched");
  const sync = DouyinCollector.prototype.startSync;
  try {
    DouyinCollector.prototype.startSync = () => false;
    await api("/v1/browser/confirm", {
      id: c.id,
      readPermissions: { videos: true, chat: true },
    });
  } finally {
    DouyinCollector.prototype.startSync = sync;
  }
  return c.nickname;
}
