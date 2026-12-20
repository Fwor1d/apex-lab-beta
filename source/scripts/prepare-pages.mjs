import "./check-build.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const manifest = JSON.parse(
  await fs.readFile(path.join(dist, "build-manifest.json")),
);
assert.equal(manifest.base, "/apex-lab-beta/");
assert.equal(manifest.appVersion, "1.0.0");
// Approved RC d31a378, Windows CI artifact 17363824215. Bind both names
// and content. Release version and Pages base are manifest metadata only.
const assets = Object.keys(manifest.assets)
  .sort()
  .map((k) => [k, manifest.assets[k].sha256]);
assert.equal(assets.length, 191);
assert.equal(
  createHash("sha256").update(JSON.stringify(assets)).digest("hex"),
  "0acb74350f68557e94711d2fd5c34d4533fb8fe035f82ae2c948ff5ba697a427",
);

const out = await fs.mkdtemp(path.join(root, "tmp", "pages-"));
await fs.cp(dist, out, { recursive: true });
for (const dir of ["", "mobile", "telemetry", "reports", "atlas"]) {
  const target = path.join(out, dir);
  await fs.mkdir(target, { recursive: true });
  if (dir !== "atlas")
    await fs.copyFile(
      path.join(import.meta.dirname, "pages/retire-beta.js"),
      path.join(target, "sw.js"),
    );
  if (!dir) continue;
  const route = dir === "mobile" ? "telemetry" : dir;
  await fs.writeFile(
    path.join(target, "index.html"),
    `<!doctype html><html lang="ru"><meta charset="utf-8"><title>APEX LAB</title><meta http-equiv="refresh" content="0;url=../#${route}"><a href="../#${route}">Открыть APEX LAB</a></html>\n`,
    { flag: "wx" },
  );
}
if (process.env.GITHUB_OUTPUT)
  await fs.appendFile(process.env.GITHUB_OUTPUT, "directory=" + out + "\n");
console.log(out);
