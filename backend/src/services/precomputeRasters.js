import { workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { getDb } from '../database/db.js';
import { listPlans } from '../repositories/plans.repository.js';
import { listNetworksByPlan, heatmapByPlan } from '../repositories/scans.repository.js';
import { getSetting } from '../repositories/settings.repository.js';
import { listPolygonsByPlan } from '../repositories/polygons.repository.js';
import { heatmapRasterKey } from '../../../frontend/engine-build/lib/heatmapRasterCache.js';
import { createHeatmapRender } from '../../../frontend/engine-build/lib/heatmapRender.js';
import { rasterDigest } from '../../../frontend/engine-build/lib/rasterDigest.js';
import { buildColourLut, sanitizeHeatmapColours } from '../../../frontend/engine-build/lib/heatmapColours.js';

// The API has already initialized the database before starting its worker.
const db = getDb({ initialize: !workerData });
const previous = db.prepare('SELECT digest FROM prepared_rasters WHERE plan_id=? AND variant=?');
const save = db.prepare('INSERT OR REPLACE INTO prepared_rasters(plan_id,variant,digest,payload) VALUES(?,?,?,?)');
const remove = db.prepare('DELETE FROM prepared_rasters WHERE plan_id=? AND variant=?');
const start = performance.now();
let expected = 0, generated = 0, reused = 0, errors = 0;
let palette;
try { palette = JSON.parse(getSetting('heatmap_colours')); } catch { /* Default palette */ }
const lut = buildColourLut(sanitizeHeatmapColours(palette));

const selected = workerData ? new Set(workerData.plans) : null;
for (const { id, width, height } of listPlans()) {
  if (selected && !selected.has(id)) continue;
  const networks = listNetworksByPlan(id);
  const filters = [{}];
  for (const field of ['ssid', 'bssid']) {
    for (const value of new Set(networks.map(row => row[field]).filter(Boolean))) {
      filters.push({ [field]: value });
    }
  }
  const polygons = listPolygonsByPlan(id);
  const obsolete = new Set(db.prepare('SELECT variant FROM prepared_rasters WHERE plan_id=?').all(id).map(row => row.variant));
  for (const filter of filters) {
    const variant = JSON.stringify(filter);
    try {
      const measurements = heatmapByPlan(id, filter);
      if (!measurements.length) continue;
      expected++;
      obsolete.delete(variant);
      const input = { metric: 'rssi', calculation: 'regularized', plan: { id, width, height },
        measurements, polygons, lut, showEstimated: true, radius: 0, points: [], bands: [], apPositions: [], accessPoints: [] };
      const digest = rasterDigest(heatmapRasterKey(input));
      if (previous.get(id, variant)?.digest === digest) { reused++; continue; }
      const { image, metadata } = createHeatmapRender(input);
      const payload = gzipSync(JSON.stringify({ image: { ...image, data: Buffer.from(image.data).toString('base64') }, metadata }));
      save.run(id, variant, digest, payload);
      generated++;
    } catch (error) {
      errors++;
      console.error('Précalcul', id, variant, error.message);
    }
  }
  for (const variant of obsolete) remove.run(id, variant);
}
console.info('Précalcul', { expected, generated, reused, errors, seconds: (performance.now()-start)/1000,
  bytes: db.prepare('SELECT SUM(length(payload)) AS bytes FROM prepared_rasters').get().bytes ?? 0 });
if (errors) process.exitCode = 1;
