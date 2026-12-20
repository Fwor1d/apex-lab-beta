// Only the checked static tree is eligible for the review artifact. No test
// outputs, snapshots, sources or recordings are copied from the workspace.
import "./check-build.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const ref = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const dist = path.join(root, "dist");
const manifest = JSON.parse(
  await fs.readFile(path.join(dist, "build-manifest.json"), "utf8"),
);
assert.equal(manifest.base, "/apex-lab/");
assert.equal(manifest.appVersion, "1.0.0-rc.1");
assert.match(ref, /^[0-9a-f]{40}$/);
const out = await fs.mkdtemp(path.join(root, "tmp", "candidate-"));
await fs.cp(dist, path.join(out, "apex-lab"), { recursive: true });
await fs.writeFile(
  path.join(out, "START.txt"),
  [
    "APEX LAB · Le Mans Ultimate · " + manifest.appVersion,
    "Git " + ref,
    "",
    "Распакуйте ZIP в отдельную пустую папку. Из папки с этим файлом запустите",
    "macOS / Linux    python3 -m http.server 4190 --bind 127.0.0.1",
    "Windows          py -3 -m http.server 4190 --bind 127.0.0.1",
    "Откройте http://127.0.0.1:4190/apex-lab/ . Остановить сервер можно через Ctrl+C.",
    "",
    "В «Сессиях» выберите локальную .duckdb. Не копируйте её в папку сервера.",
    "A — опора, B — разбираемый круг. В «Обзоре» нажмите совет тренера.",
    "Сверьте показание с графиком на выбранном участке. Из карточки выберите",
    "«Сохранить разбор» → «Сохранить HTML». Отчёт открывается и без сервера.",
    "",
    "В DEMO доступны только демонстрационные данные. Для тренера нужна допустимая пара LMU.",
    "Без трёх сопоставимых кругов помимо A частота не даёт вывода о повторении.",
    "При отсутствии координат используйте шкалу и графики. Атлас — справочный.",
    "",
  ].join("\n"),
);
if (process.env.GITHUB_OUTPUT)
  await fs.appendFile(process.env.GITHUB_OUTPUT, "directory=" + out + "\n");
console.log(out);
