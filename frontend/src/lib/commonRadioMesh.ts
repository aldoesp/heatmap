import { buildRssiMeshes, type RssiPolygonConstraint } from './heatmapRssi.js';
import { validRssiRow } from './measuredRssi.js';
import type { HeatmapRow } from '../types/api.js';
import type { PlanReference } from './triangulation.js';

/** Non-radio identifier, never matched to an access point's propagation model. */
export const ALL_RADIOS = '@all-radios';
export function buildCommonRadioMeshes(rows: HeatmapRow[], plan: PlanReference, polygons: readonly RssiPolygonConstraint[]) {
  const best = new Map<string, HeatmapRow>();
  for (const row of rows) {
    if (!validRssiRow(row, plan)) continue;
    const key = JSON.stringify([row.survey_id ?? null, row.scan_point_id]);
    const previous = best.get(key);
    if (!previous || row.rssi > previous.rssi || (row.rssi === previous.rssi && row.bssid < previous.bssid)) best.set(key, row);
  }
  // Reuse the geometric builder with one temporary validation scope. Replace
  // that scope before exposing the mesh; it never identifies a physical radio.
  const model = buildRssiMeshes([...best.values()].map(row => ({ ...row,
    bssid: '00:00:00:00:00:00', band: '2.4GHz', frequency_mhz: null,
  })), plan, { polygons });
  for (const mesh of model.meshes) mesh.scope = { ...mesh.scope, bssid: ALL_RADIOS };
  return model;
}
