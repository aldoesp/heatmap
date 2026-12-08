import type { HeatmapRow } from '../types/api.js';
import type { PlanReference } from './triangulation.js';
import { buildRssiMeshes, findUncoveredZones, type RssiPolygonConstraint, type UncoveredZone } from './heatmapRssi.js';
import { buildRegularizedRssiField, type RssiCalculation } from './regularizedRssi.js';
import { buildDirectionalCoverageField, buildCoverageField } from './coverageField.js';
import { rasterizeRegularizedRssi, type RssiContour } from './regularizedRaster.js';
import {
  chooseRasterSize,
  MAX_RASTER_DIMENSION,
  MAX_EXPORT_RASTER_DIMENSION,
  rasterizeRssiHybrid,
  rasterizeRssiMeshes,
  type RssiRaster,
} from './heatmapRaster.js';
import { buildZoneMask, pointInPolygonPx } from './polygon.js';
import { indexMeasuredRssi } from './measuredRssi.js';
import type { HybridSample } from './rssiHybridField.js';

export interface CoveragePoint { x: number; y: number; value: number }
export interface CoverageBand { min: number; color: string }

export interface HeatmapRenderInput {
  metric: 'rssi' | 'speed';
  calculation: RssiCalculation | 'idw'; // IDW is retained for internal experiments.
  directionalMaxDistancePx?: number;
  plan: PlanReference;
  measurements: HeatmapRow[];
  points: CoveragePoint[];
  polygons: RssiPolygonConstraint[];
  apPositions: readonly { bssid: string; x: number; y: number }[];
  accessPoints: readonly { id: string; x: number; y: number; bssids?: string[] }[];
  radius: number;
  bands: CoverageBand[];
  lut: Uint8ClampedArray;
  showEstimated: boolean;
  /** Limite du grand côté du raster ; 512 px par défaut, 2048 px pour l'export. */
  maxRasterDimension?: number;
}

export interface HeatmapMetadata { bssids: string[]; uncoveredZones: UncoveredZone[] }
export interface HeatmapImage extends RssiRaster { contours: RssiContour[] }
export interface HeatmapRenderResult {
  image: HeatmapImage;
  metadata: HeatmapMetadata;
  durationMs: number;
}

function rasterDimensionLimit(
  input: HeatmapRenderInput,
  fallback: number,
): number {
  const requested = input.maxRasterDimension;
  if (requested === undefined || !Number.isFinite(requested)) return fallback;
  return Math.min(
    Math.max(2, Math.floor(requested)),
    MAX_EXPORT_RASTER_DIMENSION,
  );
}

export function heatmapRasterSize(input: HeatmapRenderInput) {
  return chooseRasterSize(
    input.plan.width,
    input.plan.height,
    rasterDimensionLimit(input, input.metric === 'speed' ? 360 : MAX_RASTER_DIMENSION),
  );
}

function zonePredicate(input: HeatmapRenderInput): (x: number, y: number) => boolean {
  const { plan, polygons } = input;
  if (!polygons.length) return () => true;
  const masks = polygons.flatMap(p => {
    const mask = buildZoneMask(p.vertices, plan.width, plan.height);
    return mask ? [mask] : [];
  });
  return (x, y) => masks.some(mask => x >= mask.minX && x <= mask.maxX && y >= mask.minY && y <= mask.maxY && pointInPolygonPx(x, y, mask.pixels));
}

/** Same banded IDW as the previous canvas renderer, now independent of the DOM. */
function rasterizeSpeed(input: HeatmapRenderInput): HeatmapImage {
  const { plan, points, radius, bands } = input;
  const { width, height } = heatmapRasterSize(input);
  const data = new Uint8ClampedArray(width * height * 4);
  const allowed = zonePredicate(input);
  const samples = points.map(p => ({ x: p.x * plan.width, y: (1 - p.y) * plan.height, value: p.value }));
  const palette = bands.map(b => ({ min: b.min, rgb: [1, 3, 5].map(i => parseInt(b.color.slice(i, i + 2), 16)) }));
  const smoothingDistance = Math.max(radius * .35, 1);
  const supportDistance = Math.max(radius * 3, Math.min(plan.width, plan.height) * .12);
  let coveredPixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const px = x / (width - 1) * plan.width, py = y / (height - 1) * plan.height;
    if (!allowed(px, plan.height - py)) continue;
    let sum = 0, weights = 0, nearestSquared = Infinity;
    for (const sample of samples) {
      const dx = px - sample.x, dy = py - sample.y, d2 = dx * dx + dy * dy;
      nearestSquared = Math.min(nearestSquared, d2);
      const weight = 1 / (d2 + smoothingDistance ** 2);
      sum += sample.value * weight; weights += weight;
    }
    if (!weights || nearestSquared > supportDistance ** 2) continue;
    const rgb = (palette.find(b => sum / weights >= b.min) ?? palette[palette.length - 1])?.rgb;
    if (!rgb) continue;
    const t = Math.sqrt(nearestSquared) / supportDistance;
    const fade = t < .7 ? 1 : 1 - (t - .7) / .3;
    const i = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = rgb[c];
    data[i + 3] = Math.round(Math.round(255 * .75) * fade);
    if (data[i + 3]) coveredPixels++;
  }
  return { width, height, data, coveredPixels, contours: [] };
}

function fitRssi(input: HeatmapRenderInput) {
  const { plan, measurements, polygons } = input;
  const model = buildRssiMeshes(measurements, plan, { polygons });
  const field = input.calculation === 'directional'
    ? buildDirectionalCoverageField(model.meshes, polygons, input.directionalMaxDistancePx)
    : input.calculation !== 'hybrid'
    ? buildRegularizedRssiField(measurements, plan, polygons, model.meshes, 1, input.calculation)
    : buildCoverageField(model.meshes, polygons, input.apPositions, input.accessPoints);
  const measured = indexMeasuredRssi(measurements, plan, polygons, heatmapRasterSize(input));
  const sample = (x: number, y: number) => measured.sampleAt(x, y) ?? field.sample(x, y);
  return { model, measured, field: { ...field, sample } };
}

const noData = (): HybridSample => ({ status: 'NO_DATA', rssi: null });

export function prepareHeatmapProbe(input: HeatmapRenderInput): (x: number, y: number) => HybridSample {
  if (input.metric === 'speed') return noData;
  const field = fitRssi(input).field;
  return (x, y) => ({ ...field.sample(x, y) });
}

/** Called in a worker. The raster and hover probe share the same fitted field. */
export function createHeatmapRender(input: HeatmapRenderInput): HeatmapRenderResult & { sample: (x: number, y: number) => HybridSample } {
  const start = performance.now();
  if (input.metric === 'speed') {
    return { image: rasterizeSpeed(input), metadata: { bssids: [], uncoveredZones: [] }, durationMs: performance.now() - start,
      sample: noData };
  }
  const { plan, polygons, lut, showEstimated } = input;
  const { model, measured, field } = fitRssi(input);
  const size = heatmapRasterSize(input);
  let image: HeatmapImage;
  if (input.calculation !== 'hybrid') {
    image = rasterizeRegularizedRssi(field, plan.width, plan.height, size.width, size.height, lut, showEstimated, input.calculation !== 'directional');
  } else {
    const raster = polygons.length
      ? rasterizeRssiHybrid(field, zonePredicate(input), plan.width, plan.height, size.width, size.height, lut, .75, showEstimated)
      : rasterizeRssiMeshes(model.meshes, plan.width, plan.height, size.width, size.height, lut, .75, measured.rasterValues(), true);
    image = { ...(raster ?? { ...size, data: new Uint8ClampedArray(size.width * size.height * 4), coveredPixels: 0 }), contours: [] };
  }
  return { image, sample: (x, y) => ({ ...field.sample(x, y) }), durationMs: performance.now() - start,
    metadata: { bssids: [...measured.bssids], uncoveredZones: findUncoveredZones(model, polygons, plan) } };
}
