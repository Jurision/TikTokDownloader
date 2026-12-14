import { app, setup, collector } from "./local.mjs";
try {
  if (collector.accountUid)
    throw Error("Already connected. Check status before reauthorizing.");
  const nickname = await setup();
  console.error(
    JSON.stringify({ nickname, connected: !!collector.accountUid }),
  );
} catch (e) {
  console.error(
    e.message.startsWith("/v1/") ||
      e.message.startsWith("Account") ||
      e.message.startsWith("Already")
      ? e.message
      : "desktop_connection_failed",
  );
  process.exitCode = 1;
} finally {
  await app.close();
}
