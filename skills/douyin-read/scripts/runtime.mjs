import { homedir } from "node:os";
import { resolve, relative, isAbsolute, sep, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const home = resolve(process.env.DY_HOME || join(homedir(), ".douyin-read"));
const rel = relative(repo, home);
if (!(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep))) {
  throw Error("Place DY_HOME outside the checkout");
}
export const imDirectory = join(home, "im");
export const reviewDirectory = join(home, "review");
export function accountName() {
  const name = process.env.DY_ACCOUNT?.trim();
  if (!name) throw Error("Set DY_ACCOUNT locally before login");
  return name;
}
export const reviewRoot = resolve(
  process.env.DY_REVIEW_ROOT || join(home, "DouyinDataReview"),
);
export function reviewModule(name) {
  return import(
    pathToFileURL(resolve(reviewRoot, "collector", name + ".mjs")).href
  );
}
