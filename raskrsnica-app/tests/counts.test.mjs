// Count import checks: example file, template round-trip, Serbian headers from older files. Run: node tests/counts.test.mjs
import { readFileSync } from 'fs';
import { parseCSV, parseCounts, templateRows, applyCounts } from '../js/counts.js';
import { demoScene, sceneForHour } from '../js/scene.js';

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fail++; };
const scene = demoScene();

const ex = parseCounts(parseCSV(readFileSync(new URL('../examples/counts-example.csv', import.meta.url), 'utf8')), scene.approaches);
check(ex.quarterly && ex.rows === 240 && !ex.warnings.length, `example file: ${ex.rows} rows in 15-min intervals, no warnings`);
check(ex.hours.length === 15 && Object.keys(ex.counts[ex.peak]).length === 4, `example file: 15 hours, all 4 approaches (peak ${ex.peak}:00)`);

const t = templateRows(scene);
check(t[0][0] === 'Hour' && t[1][1] === 'N', 'template: English header and compass codes');
t[1][3] = 10; t[1][4] = 20; t[1][5] = 5;
const rt = parseCounts(t, scene.approaches);
check(rt.counts[6]?.a0?.T === 20, 'template: a filled-in row is read back');

const sr = parseCounts([['Sat', 'Prilaz', 'Levo', 'Pravo', 'Desno'], ['07:00', 'sever', 1, 2, 3], ['07:00', 'zapad', 4, 5, 6]], scene.approaches);
check(sr.counts[7]?.a0?.R === 3 && sr.counts[7]?.a3?.L === 4, 'older Serbian headers and direction names still import');

const s2 = JSON.parse(JSON.stringify(scene));
applyCounts(s2, ex);
check(sceneForHour(s2, ex.peak).approaches.every((a) => a.source === 'count'), 'applied counts mark every approach as counted');

console.log(fail ? `FAILED: ${fail}` : 'ALL COUNT TESTS PASSED');
process.exit(fail ? 1 : 0);
