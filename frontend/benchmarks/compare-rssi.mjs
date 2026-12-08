// After running npm test in frontend, run from the repository root:
// node frontend/benchmarks/compare-rssi.mjs 209-207 [path/to/reference/heatmapRender.js]
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHeatmapRender, prepareHeatmapProbe } from '../tests-build/src/lib/heatmapRender.js';
import { buildColourLut, DEFAULT_HEATMAP_COLOURS } from '../tests-build/src/lib/heatmapColours.js';
import { buildZoneMask, pointInPolygonPx } from '../tests-build/src/lib/polygon.js';

const [planName, referencePath] = process.argv.slice(2);
if (!planName) throw new Error('Indiquer le nom du plan à évaluer.');
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const Database = require('better-sqlite3');
const db = new Database(process.env.DB_PATH ?? fileURLToPath(new URL('../../backend/data/heatmap.db', import.meta.url)),
  { readonly: true, fileMustExist: true });

const plans = db.prepare('SELECT id, width, height FROM plans WHERE name = ?').all(planName);
if (plans.length !== 1) throw new Error('Le nom doit identifier un unique plan.');
const [plan] = plans;
const polygons = db.prepare('SELECT id, vertices FROM polygons WHERE plan_id = ?').all(plan.id)
  .map(zone => ({ ...zone, vertices: JSON.parse(zone.vertices) }));
const masks = polygons.map(zone => buildZoneMask(zone.vertices, plan.width, plan.height)).filter(Boolean);
const query = db.prepare(`
  SELECT * FROM (
    SELECT p.id AS scan_point_id, p.plan_id, p.survey_id, p.x, p.y, o.bssid, o.ssid,
           o.band, o.frequency_mhz, o.rssi, o.timestamp_us,
           ROW_NUMBER() OVER (PARTITION BY p.id, o.bssid ORDER BY o.rssi DESC, o.id DESC) AS rank
    FROM scan_points p JOIN scans s ON s.scan_point_id = p.id
    JOIN observations o ON o.scan_id = s.id
    WHERE p.plan_id = ? AND p.is_enabled = 1 AND s.mode = 'live'
      AND NOT EXISTS (SELECT 1 FROM bssid_rules b WHERE b.bssid = o.bssid AND b.blacklisted)
  ) WHERE rank = 1
`);
const measurements = query.all(plan.id).filter(row => !polygons.length || masks.some(
  mask => pointInPolygonPx(row.x * plan.width, row.y * plan.height, mask.pixels)
));
const apPositions = db.prepare('SELECT bssid, x, y FROM ap_positions WHERE plan_id = ?').all(plan.id);
const accessPoints = db.prepare('SELECT id, x, y, bssids FROM access_points WHERE plan_id = ?').all(plan.id)
  .map(ap => ({ ...ap, bssids: JSON.parse(ap.bssids) }));
db.close();
if (!measurements.length) throw new Error('Aucun relevé exploitable.');

const input = { plan, polygons, apPositions, accessPoints, measurements, metric: 'rssi',
  points: [], bands: [], radius: 0, showEstimated: true, lut: buildColourLut(DEFAULT_HEATMAP_COLOURS) };
const methods = ['hybrid', 'regularized', 'idw'].map(calculation => ({
  name: calculation, calculation, render: createHeatmapRender, probe: prepareHeatmapProbe,
}));
if (referencePath) {
  const reference = await import(pathToFileURL(resolve(referencePath)).href);
  for (const calculation of ['hybrid', 'regularized']) methods.push({
    name: calculation + '-reference', calculation, render: reference.createHeatmapRender, probe: reference.prepareHeatmapProbe,
  });
}

const position = row => JSON.stringify([row.x, row.y]);
const quadrant = row => [row.x < .5, row.y < .5].join('/');
const timestamp = row => row.timestamp_us > 0
  ? JSON.stringify([row.survey_id, row.bssid, row.band, row.frequency_mhz, row.timestamp_us]) : null;

function summarize(cases) {
  if (!cases.length) return { n: 0 };
  const errors = cases.map(({ truth, prediction }) => prediction.rssi - truth.rssi);
  const average = values => values.reduce((sum, v) => sum + v, 0) / values.length;
  const rounded = value => +value.toFixed(2);
  const absoluteErrors = errors.map(Math.abs).sort((a, b) => a - b);
  return { n: cases.length, maeDb: rounded(average(absoluteErrors)),
    p90AbsDb: rounded(absoluteErrors[Math.ceil(.9 * cases.length) - 1]),
    rmseDb: rounded(Math.sqrt(average(errors.map(e => e ** 2)))), biasDb: rounded(average(errors)),
    falseGood: cases.filter(({ truth, prediction }) => truth.rssi < -67 && prediction.rssi >= -67).length,
    belowGood: cases.filter(({ truth }) => truth.rssi < -67).length,
    falseAtLeastFair: cases.filter(({ truth, prediction }) => truth.rssi < -75 && prediction.rssi >= -75).length,
    belowFair: cases.filter(({ truth }) => truth.rssi < -75).length };
}

function validate(fold, radioOnly) {
  const predictions = [];
  for (const key of new Set(measurements.map(fold))) {
    const test = measurements.filter(row => fold(row) === key);
    const purge = new Set(test.map(timestamp).filter(Boolean));
    const training = measurements.filter(row => fold(row) !== key && !purge.has(timestamp(row)));
    const targets = new Map();
    for (const row of test) {
      const target = radioOnly ? JSON.stringify([position(row), row.bssid]) : position(row);
      const previous = targets.get(target);
      if (!previous || row.rssi > previous.rssi) targets.set(target, row);
    }
    const prepared = new Map();
    for (const truth of targets.values()) {
      const radio = radioOnly ? truth.bssid : null;
      if (!prepared.has(radio)) {
        const rows = radio ? training.filter(r => r.bssid === radio) : training;
        prepared.set(radio, methods.map(({ calculation, probe }) => probe({ ...input, calculation, measurements: rows })));
      }
      const row = prepared.get(radio).map(sample => {
        const prediction = sample(truth.x * plan.width, truth.y * plan.height);
        // Ne jamais scorer l'ancrage d'un point voisin occupant le même pixel.
        return prediction.status === 'NO_DATA' || prediction.status === 'MEASURED' ? null : { truth, prediction };
      });
      predictions.push(row);
    }
  }
  const common = predictions.filter(row => row.every(Boolean));
  return { targets: predictions.length, methods: Object.fromEntries(methods.map(({ name }, i) => [
    name, { available: summarize(predictions.map(row => row[i]).filter(Boolean)),
      common: summarize(common.map(row => row[i])) },
  ])) };
}

const validation = {
  pointAllRadios: validate(position, false), quadrantAllRadios: validate(quadrant, false),
  pointPerRadio: validate(position, true), quadrantPerRadio: validate(quadrant, true),
};
const renderMs = Object.fromEntries(methods.map(({ name, calculation, render }) => [
  name, [512, 2048].map(maxRasterDimension => {
    const times = [];
    for (let i = 0; i < 3; i++) {
      times.push(render({ ...input, calculation, maxRasterDimension }).durationMs);
    }
    times.sort((a, b) => a - b);
    return { maxRasterDimension, median: +times[1].toFixed(1) };
  }),
]));
console.log(JSON.stringify({ plan: planName, validation, renderMs }, null, 2));
