import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { matchLayout } from "../../app/data/layout-matcher.js";

const { tracks } = JSON.parse(
  await readFile(new URL("../../app/atlas/catalog.json", import.meta.url)),
);
const rows = tracks.flatMap((t) => t.layouts);
const resolve = (track, layout) =>
  matchLayout(tracks, { track, layout }).layout?.id;

test("LMU 1.5 catalog has unique stable IDs, name matches and publication-safe assets", async () => {
  assert.equal(new Set(tracks.map((t) => t.id)).size, 20);
  assert.equal(rows.length, 41);
  assert.equal(new Set(rows.map((l) => l.id)).size, 41);
  assert.equal(new Set(rows.map((l) => l.lmu)).size, 41);
  const shapes = new Map();
  for (const t of tracks)
    for (const l of t.layouts) {
      assert.equal(resolve(t.id, l.id), l.id);
      assert.equal(resolve(t.name, l.name), l.id);
      assert.equal(resolve(null, l.lmu), l.id);
      for (const alias of l.aliases) {
        if (t.aliases.includes(alias) || t.name === alias) continue;
        assert.equal(resolve(t.name, alias), l.id, t.name + " / " + alias);
      }
      const url = new URL(
        "../../" + (l.file.startsWith("engine/") ? "" : "app/") + l.file,
        import.meta.url,
      );
      const bytes = await readFile(url);
      assert.equal(
        createHash("sha256").update(bytes).digest("hex"),
        l.sha256,
        l.id,
      );
      const { geometry: g, properties: p } = JSON.parse(bytes);
      assert.equal(g.type, "LineString");
      if (l.file.startsWith("atlas/")) {
        assert.equal(p.id, l.id);
        assert.equal(p.source.license, "ODbL-1.0");
        assert.ok(p.source.wayIds.length);
      }
      const points = g.coordinates;
      assert.equal(points.length, l.vertices);
      assert.deepEqual(points[0], points.at(-1), l.id);
      assert.ok(
        points.length >= 50 &&
          points.every((pt) => pt.length === 2 && pt.every(Number.isFinite)),
      );
      let length = 0;
      for (let j = 1; j < points.length; j++) {
        const [lon, lat] = points[j],
          [x, y] = points[j - 1];
        length +=
          111195 *
          Math.hypot((lon - x) * Math.cos((lat * Math.PI) / 180), lat - y);
      }
      assert.equal(Math.round(length), l.metres, l.id);
      const key = JSON.stringify(points);
      if (!shapes.has(key)) shapes.set(key, []);
      shapes.get(key).push(l.id);
    }
  assert.deepEqual(
    [...shapes.values()]
      .filter((ids) => ids.length > 1)
      .map((ids) => ids.sort())
      .sort(),
    [
      ["algarve-elms", "algarve-gp"],
      ["imola-elms", "imola-gp"],
      ["silverstone-gp", "silverstone-wec"],
      ["spa-elms", "spa-endurance", "spa-gp"],
    ],
  );
});

test("incomplete or conflicting names never silently fall back to GP", () => {
  for (const pair of [
    ["Bahrain", null],
    ["Indianapolis", "неизвестно"],
    ["неизвестно", "Watkins Glen Short"],
    ["Silverstone", "Unknown"],
    ["Spa", "Spa"],
    ["Bahrain International Circuit", "Bahrain International Circuit"],
    ["Sebring School Circuit", "WEC"],
    ["Not a circuit", "GP"],
    ["Silverstone", "Paul Ricard - 3A"],
    [null, null],
  ])
    assert.equal(resolve(...pair), undefined);
  assert.equal(resolve("Portimão", "elms"), "algarve-elms");
  assert.equal(
    resolve("Circuit Paul Ricard", "1A V2 short"),
    "paul-ricard-1av2-short",
  );
  assert.equal(
    resolve("Silverstone", "Silverstone International Circuit"),
    "silverstone-international",
  );
  assert.equal(resolve("COTA National Circuit"), "cota-national");
  assert.equal(resolve("Watkins Glen", "Short"), "watkins-glen-short");
  assert.equal(resolve("Bahrain", "Outer"), "bahrain-outer");
});

test("reviewed LMU names stay mapped to the correct track, layout and outline", () => {
  // Update only after independently checking the shape against its layout.
  const bindings = tracks
    .flatMap((t) => t.layouts.map((l) => [t.id, l.id, l.lmu, l.sha256]))
    .sort();
  assert.equal(
    createHash("sha256").update(JSON.stringify(bindings)).digest("hex"),
    "e7c6ed7a0acf8915229b39012a61fc2b69832055e02f874ff9d81d1e08f06eec",
  );
});

test("combined venue and layout aliases match with or without a separate layout field", () => {
  for (const [label, expected] of [
    ["Portimão ELMS", "algarve-elms"],
    ["Bahrain International Circuit · Paddock", "bahrain-paddock"],
    ["Watkins Glen International Short Course", "watkins-glen-short"],
    ["Circuit Paul Ricard 1A V2 Short", "paul-ricard-1av2-short"],
    ["COTA National", "cota-national"],
  ]) {
    assert.equal(resolve(label), expected, label);
    assert.equal(resolve(null, label), expected);
    assert.equal(resolve(label, label), expected);
    assert.equal(resolve(label, "GP"), undefined);
  }
  assert.equal(resolve("Silverstone International"), undefined);
  assert.equal(resolve("Bahrain Outer", "Bahrain Paddock"), undefined);
});
