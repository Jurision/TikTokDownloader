// Explicit first-time login only. Never invoked by a read command.
import { createClient, configureLogger } from "douyin-im";
import {
  mkdirSync,
  existsSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { imDirectory, accountName } from "./runtime.mjs";

const expected = accountName();
mkdirSync(imDirectory, { recursive: true, mode: 0o700 });
if (readdirSync(imDirectory).length)
  throw Error("Use an empty IM directory for a new session");
const qr = join(imDirectory, "login.png");
configureLogger({ level: "error", color: false });
const client = createClient({
  dataDir: imDirectory,
  autoLoad: false,
  localState: false,
});
let issued = false,
  done = false;
function finish(status) {
  if (done) return;
  done = true;
  if (issued && existsSync(qr)) unlinkSync(qr);
  console.log(status);
  setTimeout(() => process.exit(status === "online" ? 0 : 1), 500);
}
let timer = setTimeout(() => finish("timeout"), 160000);
client.on("system.login.qrcode", ({ account, qrcodeBase64 }) => {
  if (issued) return finish("expired");
  const data = Buffer.from(qrcodeBase64, "base64");
  if (!data.subarray(0, 4).equals(Buffer.from("89504e47", "hex")))
    return finish("invalid-qr");
  writeFileSync(qr, data, { flag: "wx", mode: 0o600 });
  issued = true;
  console.log("Scan the local QR file:", qr);
  account.continueLogin().catch(() => finish("confirmation-failed"));
});
client.on("system.login.verification", async ({ verification }) => {
  if (!process.argv.includes("--manual-verification"))
    return finish("verification-required");
  clearTimeout(timer);
  timer = setTimeout(() => finish("verification-timeout"), 310000);
  try {
    const url = await verification.openUrl({
      openBrowser: false,
      timeoutMs: 300000,
    });
    const parsed = new URL(url);
    if (parsed.hostname !== "127.0.0.1" || parsed.protocol !== "http:")
      return finish("invalid-host");
    console.log(
      "Private verification URL, open manually on this machine:",
      url,
    );
    await verification.open({ openBrowser: false });
  } catch {
    finish("verification-stopped");
  }
});
for (const k of ["sms", "voice", "error"])
  client.on("system.login." + k, () => finish(k));
client.on("system.online", ({ account }) => {
  clearTimeout(timer);
  setTimeout(
    () => finish(account.nickname === expected ? "online" : "account-mismatch"),
    2500,
  );
});
client.login().catch(() => finish("login-failed"));
