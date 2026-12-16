import { createDirectionalField } from './directionalRssi.js';
import { zoneVisibility } from './rssiLocalSupport.js';
import { normalizedToPlanPixel, type NormalizedCoord } from './coords.js';
import { buildZoneMask, GEOMETRY_EPSILON_PX, pointInPolygonPx, type ZoneMask } from './polygon.js';
import {
  combineHybridFields,
  createHybridField,
  preferredHybridSample,
  type HybridField,
  type HybridSample,
} from './rssiHybridField.js';
import { sampleTriangleMesh, type InterpolationMesh } from './triangulation.js';

type Ap = { bssid: string; x: number; y: number };
type AccessPoint = { id: string; x: number; y: number; bssids?: string[] };
type Zone = { id: string; vertices: readonly NormalizedCoord[] };

interface ZonedField {
  field: HybridField;
  /** Index dans `masks`. */
  maskIndex: number;
}

type DataSample = Exclude<HybridSample, { status: 'NO_DATA' }>;

/**
 * Combine des champs dont plusieurs partagent la même zone. Le test
 * d'appartenance est mémoïsé pour la durée d'un pixel : dix BSSID d'une même
 * zone ne parcourent plus dix fois le polygone.
 */
function combineZonedFields(
  entries: readonly ZonedField[],
  masks: readonly ZoneMask[],
): HybridField {
  const maskGenerations = new Uint32Array(masks.length);
  const maskInside = new Uint8Array(masks.length);
  let generation = 0;

  return {
    model: null,
    sample(xPx: number, yPx: number): HybridSample {
      generation += 1;
      if (generation > 0xffffffff) {
        maskGenerations.fill(0);
        generation = 1;
      }

      let best: DataSample | null = null;
      for (const entry of entries) {
        const mask = masks[entry.maskIndex];
        if (maskGenerations[entry.maskIndex] !== generation) {
          maskGenerations[entry.maskIndex] = generation;
          if (
            xPx < mask.minX - GEOMETRY_EPSILON_PX ||
            xPx > mask.maxX + GEOMETRY_EPSILON_PX ||
            yPx < mask.minY - GEOMETRY_EPSILON_PX ||
            yPx > mask.maxY + GEOMETRY_EPSILON_PX
          ) {
            maskInside[entry.maskIndex] = 0;
          } else {
            maskInside[entry.maskIndex] = pointInPolygonPx(xPx, yPx, mask.pixels) ? 1 : 0;
          }
        }
        if (maskInside[entry.maskIndex] === 0) continue;

        const sample = entry.field.sample(xPx, yPx);
        if (sample.status === 'NO_DATA') continue;
        best = preferredHybridSample(best, sample);
      }
      return best ?? { status: 'NO_DATA', rssi: null };
    },
  };
}

/** Champ commun au rendu et à la sonde. Chaque maillage reste dans sa zone. */
export function buildCoverageField(
  meshes: readonly InterpolationMesh[],
  polygons: readonly Zone[],
  apPositions: readonly Ap[],
  accessPoints: readonly AccessPoint[],
): HybridField {
  const buildField = (mesh: InterpolationMesh, visibility?: ReturnType<typeof zoneVisibility>): HybridField => {
    const source = {
      bssid: mesh.scope.bssid,
      band: mesh.scope.band,
      surveyId: mesh.scope.surveyId,
    };
    if (polygons.length === 0) {
      return {
        model: null,
        sample(x, y) {
          const sample = sampleTriangleMesh(mesh, x, y);
          return sample.status === 'INTERPOLATED' && sample.supported
            ? { status: 'INTERPOLATED', rssi: sample.rssi, confidence: 1, source }
            : { status: 'NO_DATA', rssi: null };
        },
      };
    }

    const bssid = mesh.scope.bssid.trim().toLowerCase();
    const position = apPositions.find((ap) => ap.bssid.trim().toLowerCase() === bssid)
      ?? accessPoints.find((ap) => ap.bssids?.some((b) => b.trim().toLowerCase() === bssid));
    const ap = position && Number.isFinite(position.x) && Number.isFinite(position.y)
      ? normalizedToPlanPixel(position.x, position.y, mesh.width, mesh.height)
      : null;
    return createHybridField(mesh, { ap, bounded: { visibility } });
  };

  if (polygons.length === 0) {
    return combineHybridFields(meshes.map(mesh => buildField(mesh)));
  }

  const zoneById = new Map<string, Zone>();
  for (const polygon of polygons) {
    if (!zoneById.has(polygon.id)) zoneById.set(polygon.id, polygon);
  }
  const maskIndexByGeometry = new Map<string, number | null>();
  const masks: ZoneMask[] = [];
  const visibility: ReturnType<typeof zoneVisibility>[] = [];
  const entries: ZonedField[] = [];

  for (const mesh of meshes) {
    const zone = mesh.polygonId == null ? undefined : zoneById.get(mesh.polygonId);
    if (!zone) continue;

    const key = JSON.stringify([zone.id, mesh.width, mesh.height]);
    let maskIndex = maskIndexByGeometry.get(key);
    if (maskIndex === undefined) {
      const mask = buildZoneMask(zone.vertices, mesh.width, mesh.height);
      maskIndex = mask ? masks.push(mask) - 1 : null;
      if (mask) visibility.push(zoneVisibility(mask.pixels));
      maskIndexByGeometry.set(key, maskIndex);
    }
    if (maskIndex === null) continue;
    entries.push({ field: buildField(mesh, visibility[maskIndex]), maskIndex });
  }

  return combineZonedFields(entries, masks);
}

export function buildDirectionalCoverageField(
  meshes: readonly InterpolationMesh[], polygons: readonly Zone[], maxDistancePx?: number, includeUnsupported = false,
): HybridField {
  const fields: HybridField[] = [];
  for (const mesh of meshes) {
    const zone = polygons.find(p => p.id === mesh.polygonId);
    if (polygons.length && !zone) continue;
    const field = createDirectionalField(mesh, { zone, maxDistancePx, includeUnsupported });
    const source = { bssid: mesh.scope.bssid, surveyId: mesh.scope.surveyId, band: mesh.scope.band };
    // Each group owns its scratch sample until the next synchronous evaluation.
    const samples = {
      MEASURED: { status: 'MEASURED' as const, confidence: 1, rssi: 0, source },
      INTERPOLATED: { status: 'INTERPOLATED' as const, confidence: 1, rssi: 0, source },
      EXTRAPOLATED: { status: 'EXTRAPOLATED' as const, confidence: 1, rssi: 0, source },
    };
    fields.push({ model: null, sample(x, y) {
      const sample = field.sampleBorrowed(x, y);
      if (sample.status === 'NO_DATA') return sample;
      const result = samples[sample.status];
      result.rssi = sample.rssi;
      return result;
    } });
  }
  return combineHybridFields(fields);
}
