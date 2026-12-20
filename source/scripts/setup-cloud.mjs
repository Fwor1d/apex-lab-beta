import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
if (Number(process.versions.node.split(".")[0]) < 22)
  throw Error("Node.js >=22 required");
for (const dir of ["tmp", "evidence", ".cache/npm"])
  fs.mkdirSync(path.join(root, dir), { recursive: true });

// npm run provides the JS entry point. Launch it with the current Node binary
// so Windows does not need to start a .cmd file through a shell.
const cli = process.env.npm_execpath;
if (!cli && process.platform === "win32")
  throw Error("Use npm run setup:cloud from the application directory.");
for (const args of [
  [
    "ci",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--cache",
    path.join(root, ".cache/npm"),
  ],
  ["run", "build", "--", "--base=/apex-lab/"],
  ["run", "check:build"],
  ["run", "check:security"],
  ["run", "check:provenance"],
]) {
  execFileSync(cli ? process.execPath : "npm", cli ? [cli, ...args] : args, {
    cwd: root,
    stdio: "inherit",
  });
}
console.log(
  "APEX LAB ready. Run npm test, then npm run dev. No private recordings or runtime credentials required.",
);
