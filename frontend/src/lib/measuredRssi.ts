import type { HeatmapRow } from '../types/api.js';
import { imagePixelToPlanPixel } from './coords.js';
import type { RssiPolygonConstraint } from './heatmapRssi.js';
import type { RasterSize } from './heatmapRaster.js';
import { buildZoneMask, pointInPolygonPx, type ZoneMask } from './polygon.js';
import type { HybridSample } from './rssiHybridField.js';
import type { PlanReference } from './triangulation.js';

export function validRssiRow(row: HeatmapRow, plan: PlanReference): boolean {
  return row.plan_id === plan.id && Number.isFinite(row.rssi) && row.rssi >= -127 && row.rssi <= 0
    && Number.isFinite(row.x) && row.x >= 0 && row.x <= 1
    && Number.isFinite(row.y) && row.y >= 0 && row.y <= 1
    && !!row.bssid?.trim() && ['2.4GHz', '5GHz', '6GHz'].includes(row.band);
}

type Measurement = {
  x: number;
  y: number;
  zones: ZoneMask[];
  sample: Exclude<HybridSample, { status: 'NO_DATA' }>;
};

/** Anchor each observation to its raster pixel, also when its radio has no mesh. */
export function indexMeasuredRssi(
  rows: readonly HeatmapRow[],
  plan: PlanReference,
  polygons: readonly RssiPolygonConstraint[],
  size: RasterSize,
) {
  const cells = new Map<number, Measurement[]>();
  const bssids = new Set<string>();
  const masks = polygons.flatMap(p => buildZoneMask(p.vertices, plan.width, plan.height) ?? []);
  const cellAt = (x: number, y: number) =>
    Math.round((1 - y / plan.height) * (size.height - 1)) * size.width
      + Math.round(x / plan.width * (size.width - 1));

  for (const row of rows) {
    if (!validRssiRow(row, plan)) continue;
    const x = row.x * plan.width, y = row.y * plan.height;
    const key = cellAt(x, y);
    const entries = cells.get(key) ?? [];
    const previous = entries.find(m => m.x === x && m.y === y);
    const zones = previous?.zones ?? masks.filter(mask => pointInPolygonPx(x, y, mask.pixels));
    if (polygons.length && !zones.length) continue;
    const bssid = row.bssid.trim().toLowerCase();
    bssids.add(bssid);
    if (previous && previous.sample.rssi >= row.rssi) continue;
    const sample: Measurement['sample'] = {
      status: 'MEASURED',
      rssi: row.rssi,
      confidence: 1,
      source: { bssid, band: row.band, surveyId: row.survey_id ?? null },
    };
    if (previous) previous.sample = sample;
    else {
      entries.push({ x, y, zones, sample });
      cells.set(key, entries);
    }
  }

  function sampleAt(x: number, y: number) {
    if (x < 0 || x > plan.width || y < 0 || y > plan.height) return;
    const entries = cells.get(cellAt(x, y));
    if (!entries) return;
    let nearest: Measurement | undefined;
    let minDistance = Infinity;
    for (const m of entries) {
      if (m.zones.length && !m.zones.some(mask => pointInPolygonPx(x, y, mask.pixels))) continue;
      const distance = (x - m.x) ** 2 + (y - m.y) ** 2;
      if (distance < minDistance || (distance === minDistance && nearest && m.sample.rssi > nearest.sample.rssi)) {
        nearest = m;
        minDistance = distance;
      }
    }
    return nearest?.sample;
  }

  // The triangle-only raster visits no field sampler, so supply its measured cells directly.
  function rasterValues() {
    const values = new Map<number, number>();
    for (const key of cells.keys()) {
      const p = imagePixelToPlanPixel(key % size.width, Math.floor(key / size.width), plan.width, plan.height, size.width, size.height);
      const sample = sampleAt(p.xPx, p.yPx);
      if (sample) values.set(key, sample.rssi);
    }
    return values;
  }
  return { sampleAt, rasterValues, bssids };
}
