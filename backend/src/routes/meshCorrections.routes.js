import { ALL_RADIOS, buildCommonRadioMeshes } from '../../../frontend/engine-build/lib/commonRadioMesh.js';
import { Router } from 'express';
import { getDb } from '../database/db.js';
import { runDataWrite, commitDataTransaction } from '../cache/dataRevision.js';
import { heatmapBySurvey } from '../repositories/scans.repository.js';
import { listPolygonsByPlan } from '../repositories/polygons.repository.js';
import { buildRssiMeshes } from '../../../frontend/engine-build/lib/heatmapRssi.js';
import { correctedMesh, meshKey, meshFingerprint } from '../../../frontend/engine-build/lib/meshCorrections.js';
const router = Router();
router.get('/:planId', (req,res) => {
  res.json(getDb().prepare('SELECT payload FROM mesh_corrections WHERE plan_id=?').all(req.params.planId).map(r => JSON.parse(r.payload)));
});
router.put('/:planId', (req,res,next) => {
  try {
    const db = getDb(), body = req.body;
    if (!body || typeof body.key !== 'string' || !Number.isInteger(body.version) || typeof body.fingerprint !== 'string') return res.sendStatus(400);
    const scope = JSON.parse(body.key);
    if (!Array.isArray(scope) || scope.length !== 6 || scope[0] !== req.params.planId) return res.sendStatus(400);
    const plan = db.prepare('SELECT id,width,height FROM plans WHERE id=?').get(req.params.planId);
    const survey = db.prepare('SELECT id FROM surveys WHERE id=? AND plan_id=?').get(scope[1],req.params.planId);
    if (!plan || !survey) return res.sendStatus(404);
    const polygons = scope[5] === null ? [] : listPolygonsByPlan(plan.id);
    const model = scope[2] === ALL_RADIOS
      ? buildCommonRadioMeshes(heatmapBySurvey(survey.id),plan,polygons)
      : buildRssiMeshes(heatmapBySurvey(survey.id, { bssid: scope[2] }),plan,{polygons});
    const mesh = model.meshes.find(m => meshKey(m) === body.key);
    if (!mesh || meshFingerprint(mesh,polygons) !== body.fingerprint) return res.status(409).json({error:'Les mesures ou la zone ont changé. Recharge le maillage.'});
    if (body.triangles !== null) correctedMesh(mesh,body.triangles,polygons);
    const result = commitDataTransaction(db, () => {
      const current = db.prepare('SELECT version FROM mesh_corrections WHERE key=?').get(body.key);
      if ((current?.version ?? 0) !== body.version) throw Object.assign(new Error('Ce maillage a été modifié dans un autre onglet. Recharge les corrections.'), {status:409});
      const correction = {key:body.key,fingerprint:body.fingerprint,triangles:body.triangles,version:body.version+1};
      runDataWrite(db,'INSERT OR REPLACE INTO mesh_corrections(key,plan_id,payload,version) VALUES(?,?,?,?)',body.key,plan.id,JSON.stringify(correction),correction.version);
      return correction;
    });
    if (!result) return res.status(409).json({error:'Ce maillage a été modifié dans un autre onglet. Recharge les corrections.'});
    res.json(result);
  } catch (error) {
    if (error.status === 409) return res.status(409).json({error:error.message});
    if (error instanceof SyntaxError || !error.code) return res.status(400).json({error:error.message});
    next(error);
  }
});
export default router;
