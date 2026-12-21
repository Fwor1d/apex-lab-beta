import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),dist=path.join(root,'dist'),m=JSON.parse(await fs.readFile(path.join(dist,'build-manifest.json')));
assert.equal(m.entry,'index.html');assert.equal(m.phase,15);
for(const key of ['raceLabConnected','sectionReplayConnected','pedalLabConnected']) assert.equal(m[key],true);
for(const file of ['race-lab.js','race-lab.css','data/race-lab.js','section-replay.js','core/section-replay.js','pedal-lab.js','pedal-lab.css','data/pedal-input.js','data/pedal-training.js']) assert.ok(m.assets[file],file);
assert.equal(m.appVersion, JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version);
assert.equal(m.sectionComparisonConnected, true);
assert.equal(m.topLossesConnected, true);
assert.equal(m.timeHeatmapConnected, true);
assert.equal(m.cornerReviewConnected, true);
assert.equal(m.referenceAtlasConnected, true);
assert.equal(m.localReportConnected, true);
assert.equal(m.lapCoachConnected, true);
assert.ok(m.assets["lap-coach.js"] && m.assets["data/lap-coach.js"]);
assert.ok(m.assets['session-report.js']);
const published = (await fs.readdir(dist, { recursive: true, withFileTypes: true }))
  .filter(entry => !entry.isDirectory())
  .map(entry => {
    assert.ok(entry.isFile(), entry.name);
    return path.relative(dist, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
  });
assert.deepEqual(published.sort(), [...Object.keys(m.assets), 'build-manifest.json'].sort());

const catalog = JSON.parse(await fs.readFile(path.join(dist, 'atlas/catalog.json')));
for (const track of catalog.tracks) for (const layout of track.layouts) {
  assert.equal(m.assets[layout.file]?.sha256, layout.sha256, layout.id);
}
for (const name of ['atlas/NOTICE.txt', 'track-atlas.js', 'track-atlas.css', 'data/layout-matcher.js'])
  assert.ok(m.assets[name], name);
for (const file of ['data/measured-events.js', 'data/section-comparison.js', 'native-events.js', 'data/time-heatmap.js', 'time-heatmap.js', 'data/corner-review.js', 'corner-review.js']) {
  assert.ok(m.assets[file], 'Missing section review asset: ' + file);
}
assert.equal(m.nativeImportConnected,true);assert.equal(m.realComparisonConnected,true);assert.equal(m.realPlaybackConnected,true);assert.equal(m.realSpatialConnected,true);assert.equal(m.offlinePrepared,false);assert.equal(m.authenticSpatialAccepted,false);assert.equal(Object.keys(m.assets).filter(p=>p.endsWith('.html')).length,1);
for(const [file,info]of Object.entries(m.assets)){assert.ok(!/\.(duckdb|zip|pyc)$|node_modules|personal-data|\.venv|\.jsx$/.test(file),file);const data=await fs.readFile(path.join(dist,file));
assert.ok(!/\.(?:duckdb(?:\.wal)?|sqlite3?|db|wal|parquet|csv|zip)$/i.test(file), file);
assert.notEqual(data.toString('ascii', 8, 12), 'DUCK', file);
assert.notEqual(data.toString('ascii', 0, 15), 'SQLite format 3', file);
assert.equal(createHash('sha256').update(data).digest('hex'),info.sha256,file);if(/\.(js|html|css|json)$/.test(file)&&!file.includes('/vendor/')&&!file.startsWith('assets/ui/'))assert.ok(!/(?:\/(?:Users|home)\/[^/\s]+\/|[A-Z]:\\Users\\)/.test(data.toString()),file);}
const html=await fs.readFile(path.join(dist,'index.html'),'utf8');assert.ok(!/(?:src|href)=["']\//.test(html));assert.ok(html.includes('./app.js'));console.log('Static build verified: one entry, relative assets, no private recordings or local paths.');
