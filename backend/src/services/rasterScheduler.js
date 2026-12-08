import { Worker } from 'node:worker_threads';
import { getDb } from '../database/db.js';

// A temporary queue on the API connection follows transaction commits and rollbacks.
// At each restart reconcile every plan, including changes made while offline.
export function startRasterScheduler() {
  const db = getDb();
  db.exec('CREATE TEMP TABLE dirty_raster_plans (id TEXT PRIMARY KEY); INSERT INTO dirty_raster_plans SELECT id FROM plans');
  const sources = {
    plans: row => `SELECT ${row}.id AS id`,
    polygons: row => `SELECT ${row}.plan_id AS id`,
    scan_points: row => `SELECT ${row}.plan_id AS id`,
    scans: row => `SELECT ${row}.plan_id AS id UNION SELECT plan_id FROM scan_points WHERE id=${row}.scan_point_id`,
    observations: row => `SELECT sp.plan_id AS id FROM scans s JOIN scan_points sp ON sp.id=s.scan_point_id WHERE s.id=${row}.scan_id`,
    settings: row => `SELECT id FROM plans WHERE ${row}.key='heatmap_colours'`,
    bssid_rules: () => 'SELECT id FROM plans',
  };
  for (const [table, select] of Object.entries(sources)) {
    for (const [event, rows] of [['insert', ['NEW']], ['delete', ['OLD']], ['update', ['OLD', 'NEW']]]) {
      // ON CONFLICT in the outer statement can override INSERT OR IGNORE in a trigger.
      const queries = rows.map(select).join(' UNION ');
      db.exec(`CREATE TEMP TRIGGER raster_${table}_${event} AFTER ${event} ON main.${table} BEGIN
        INSERT INTO dirty_raster_plans SELECT id FROM (${queries})
        WHERE id NOT IN (SELECT id FROM dirty_raster_plans);
      END`);
    }
  }
  const drain = db.transaction(() => {
    const plans = db.prepare('SELECT id FROM dirty_raster_plans').pluck().all();
    db.exec('DELETE FROM dirty_raster_plans');
    return plans;
  });
  let running = false;
  function refresh() {
    if (running) return;
    const plans = drain();
    if (!plans.length) return;
    running = true;
    const worker = new Worker(new URL('./precomputeRasters.js', import.meta.url), { workerData: { plans } });
    worker.on('error', error => console.error('Précalcul des cartes', error.message));
    worker.on('exit', code => {
      running = false;
      if (code !== 0) {
        const retry = db.prepare('INSERT OR IGNORE INTO dirty_raster_plans VALUES (?)');
        db.transaction(() => plans.forEach(id => retry.run(id)))();
      }
    });
  }
  refresh();
  setInterval(refresh, 5000).unref();
}
