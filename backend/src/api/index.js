import meshCorrectionsRoutes from '../routes/meshCorrections.routes.js';
import { getDb } from '../database/db.js';
import { restoreBackup } from '../services/restoreBackup.service.js';
import { createBackup } from '../services/backup.service.js';
import { Router, text } from 'express';
import scanRoutes from '../routes/scan.routes.js';
import plansRoutes from '../routes/plans.routes.js';
import surveysRoutes from '../routes/surveys.routes.js';
import bssidRulesRoutes from '../routes/bssidRules.routes.js';
import importRoutes from '../routes/import.routes.js';
import { getStatus, getIperfStatus, getSettings, patchSettings } from '../controllers/settings.controller.js';
import { getDataRevision, trackMutation } from '../cache/dataRevision.js';

const api = Router();

api.use(trackMutation);
let activeWrites = 0;
let restoring = false;
api.use((req, res, next) => {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return next();
  const isRestore = req.method === 'POST' && req.path === '/backup/restore';
  if (restoring || (isRestore && activeWrites)) {
    return res.status(409).json({ error: 'Une opération est en cours. Réessaie dans un instant.' });
  }
  if (isRestore) {
    const origin = req.get('Origin');
    if (origin && req.get('Sec-Fetch-Site') !== 'same-origin' &&
        origin !== process.env.CORS_ORIGIN && origin !== req.protocol + '://' + req.get('host')) {
      return res.status(403).json({ error: 'Ouvre les paramètres depuis cette instance pour la restaurer.' });
    }
    if (!req.is('application/gzip') || req.get('X-Heatmap-Restore') !== 'confirm') return res.sendStatus(415);
    restoring = true;
    return restoreBackup(req).then(result => res.json(result)).catch(next).finally(() => { restoring = false; });
  }
  activeWrites++;
  res.once('close', () => { activeWrites--; });
  next();
});
api.get('/revision', (_req, res) => {
  res.set('Cache-Control', 'no-store').type('json').end(JSON.stringify(getDataRevision()));
});
api.get('/rasters/:digest', (req, res) => {
  const { digest } = req.params;
  if (!/^[0-9a-f]{64}$/.test(digest)) return res.sendStatus(400);
  const row = getDb().prepare('SELECT payload FROM prepared_rasters WHERE digest=? LIMIT 1').get(digest);
  if (!row) return res.set('Cache-Control', 'no-store').status(204).end();
  res.set({ 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Encoding': 'gzip' })
    .type('application/json').send(row.payload);
});
api.post('/backup', text({ type: 'application/vnd.heatmapper.preferences', limit: '32mb' }), async (req, res) => {
  if (typeof req.body !== 'string') return res.sendStatus(415);
  let preferences;
  try {
    preferences = JSON.parse(req.body);
  } catch {
    return res.sendStatus(400);
  }
  if (!preferences || Array.isArray(preferences) || typeof preferences !== 'object' ||
      !Object.entries(preferences).every(([key, value]) =>
        ['heatmap:activePlanId', 'heatmap:theme', 'heatmap:radiusPx', 'upload:plan'].includes(key) &&
        typeof value === 'string')) return res.sendStatus(400);
  const { archive, cleanup } = await createBackup(preferences);
  try {
    res.set('Cache-Control', 'no-store');
    await new Promise((resolve, reject) => {
      res.download(archive, 'heatmapper-backup.tar.gz', error => error ? reject(error) : resolve());
    });
  } finally {
    await cleanup();
  }
});
api.get('/health', (_req, res) => res.json({ status: 'ok' }));
api.get('/status', getStatus);
api.get('/settings/iperf-status', getIperfStatus);
api.get('/settings', getSettings);
api.patch('/settings', patchSettings);
api.use('/mesh-corrections', meshCorrectionsRoutes);
api.use('/scan', scanRoutes);
api.use('/plans', plansRoutes);
api.use('/surveys', surveysRoutes);
api.use('/bssid-rules', bssidRulesRoutes);
api.use('/import', importRoutes);

export default api;
