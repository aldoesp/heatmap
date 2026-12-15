import { zoneVisibility } from './rssiLocalSupport.js';
import type { RssiPolygonConstraint } from './heatmapRssi.js';
import {
  buildZoneMask, pointInPolygonPx, triangleInsidePolygonPx,
  type PlanPixelPoint,
} from './polygon.js';
import {
  barycentricWeightsUnclamped, buildTriangleSpatialGrid, distanceToTrianglePx,
  medianNearestNeighborDistancePx, prepareBarycentricTriangle, rssiAtPreparedTriangle,
  type GeometryPoint, type InterpolationMesh, type PreparedTriangle, type Triangle,
} from './triangulation.js';

export interface DirectionalOptions {
  /** Longueur maximale du prolongement IP en pixels. Zéro désactive le prolongement. */
  maxDistancePx?: number;
  includeUnsupported?: boolean;
  /** Fournir le polygone correspondant au polygonId d'un maillage contraint. */
  zone?: RssiPolygonConstraint;
}

export type DirectionalSample =
  | { status: 'MEASURED'; rssi: number }
  | { status: 'INTERPOLATED' | 'EXTRAPOLATED'; rssi: number; triangleId: string }
  | { status: 'NO_DATA'; rssi: null };

const noData = { status: 'NO_DATA', rssi: null } as const;

interface Edge {
  b: GeometryPoint;
  c: GeometryPoint;
}

interface Exit extends Edge {
  opposite: 0 | 1 | 2;
  key: string;
}

function makeExit(b: GeometryPoint, c: GeometryPoint, opposite: Exit['opposite']): Exit {
  return { b, c, opposite, key: JSON.stringify([b.sourceId, c.sourceId].sort()) };
}

// Intersection de ]I,P] avec un autre bord, contacts et recouvrements inclus.
// Les paramètres sont sans dimension. Une intersection au seul point I est permise.
function meetsBorder(i: PlanPixelPoint, p: PlanPixelPoint, edge: Edge): boolean {
  const dx = p.xPx - i.xPx, dy = p.yPx - i.yPx;
  const ex = edge.c.xPx - edge.b.xPx, ey = edge.c.yPx - edge.b.yPx;
  const bx = edge.b.xPx - i.xPx, by = edge.b.yPx - i.yPx;
  const det = dx * ey - dy * ex;
  const eps = 32 * Number.EPSILON;
  if (det !== 0) {
    const t = (bx * ey - by * ex) / det;
    const u = (bx * dy - by * dx) / det;
    return !Number.isFinite(t) || !Number.isFinite(u)
      || (t > eps && t <= 1 + eps && u >= -eps && u <= 1 + eps);
  }
  if (bx * dy !== by * dx) return false;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const t0 = horizontal ? bx / dx : by / dy;
  const t1 = horizontal ? (edge.c.xPx - i.xPx) / dx : (edge.c.yPx - i.yPx) / dy;
  return Math.max(t0, t1) > eps && Math.min(t0, t1) <= 1 + eps;
}

/** Un champ par maillage issu de buildRssiMeshes (plan, campagne, radio, fréquence et zone). */
export function createDirectionalField(mesh: InterpolationMesh, options: DirectionalOptions = {}) {
  const mask = options.zone && buildZoneMask(options.zone.vertices, mesh.width, mesh.height);
  const validZone = options.zone
    ? options.zone.id === mesh.polygonId && !!mask
    : mesh.polygonId == null;
  const inPlan = (x: number, y: number) =>
    Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= mesh.width && y <= mesh.height;
  const points = mesh.points.filter(p => inPlan(p.xPx, p.yPx)
    && Number.isInteger(p.rssi) && p.rssi >= -127 && p.rssi <= 0
    && (!mask || pointInPolygonPx(p.xPx, p.yPx, mask.pixels)));
  const anchors = new Map<number, Map<number, number>>();
  for (const p of points) {
    let column = anchors.get(p.xPx);
    if (!column) {
      column = new Map();
      anchors.set(p.xPx, column);
    }
    column.set(p.yPx, p.rssi);
  }
  const maxDistancePx = options.maxDistancePx ?? medianNearestNeighborDistancePx(points);

  const triangles: Triangle[] = [];
  const preparedTriangles: PreparedTriangle[] = [];
  const faces: { id: string; plane: PreparedTriangle; exits: Exit[] }[] = [];
  const incidence = new Map<string, number>();
  for (const [index, triangle] of mesh.triangles.entries()) {
    if (!options.includeUnsupported && !triangle.supported) continue;
    const plane = mesh.preparedTriangles
      ? mesh.preparedTriangles[index]
      : prepareBarycentricTriangle(triangle);
    if (plane?.status !== 'READY') continue;
    const { a, b, c } = plane;
    if (![a, b, c].every(p => inPlan(p.xPx, p.yPx))) continue;
    if (mask && !triangleInsidePolygonPx(a, b, c, mask.pixels)) continue;
    triangles.push(triangle);
    preparedTriangles.push(plane);
    const exits = [makeExit(b, c, 0), makeExit(c, a, 1), makeExit(a, b, 2)];
    for (const edge of exits) incidence.set(edge.key, (incidence.get(edge.key) ?? 0) + 1);
    faces.push({ id: triangle.id, plane, exits });
  }
  const borders = faces.map(face => ({
    ...face, exits: face.exits.filter(edge => incidence.get(edge.key) === 1),
  })).filter(face => face.exits.length > 0);
  const edges = borders.flatMap(face => face.exits);
  const spatialGrid = triangles.length === mesh.triangles.length && mesh.spatialGrid
    ? mesh.spatialGrid
    : buildTriangleSpatialGrid(triangles, mesh.width, mesh.height);
  const visible = mask ? zoneVisibility(mask.pixels) : undefined;
  const p = { xPx: 0, yPx: 0 }, i = { xPx: 0, yPx: 0 };
  const weights: [number, number, number] = [0, 0, 0];
  const observation = { status: 'MEASURED' as const, rssi: 0 };
  const estimate: Extract<DirectionalSample, { triangleId: string }> =
    { status: 'INTERPOLATED', rssi: 0, triangleId: '' };

  /** Résultat temporaire pour les boucles synchrones du raster. */
  function sampleBorrowed(xPx: number, yPx: number): DirectionalSample {
    if (!validZone || !inPlan(xPx, yPx) || (mask && !pointInPolygonPx(xPx, yPx, mask.pixels))) return noData;
    const measured = anchors.get(xPx)?.get(yPx);
    if (measured !== undefined) {
      observation.rssi = measured;
      return observation;
    }
    const col = Math.min(spatialGrid.columns - 1, Math.floor(xPx / spatialGrid.cellWidth));
    const row = Math.min(spatialGrid.rows - 1, Math.floor(yPx / spatialGrid.cellHeight));
    for (const index of spatialGrid.cells[row * spatialGrid.columns + col]) {
      const rssi = rssiAtPreparedTriangle(xPx, yPx, preparedTriangles[index]);
      if (rssi === null) continue;
      estimate.status = 'INTERPOLATED';
      estimate.rssi = rssi;
      estimate.triangleId = triangles[index].id;
      return estimate;
    }
    if (!(maxDistancePx > 0) || !Number.isFinite(maxDistancePx)) return noData;

    p.xPx = xPx;
    p.yPx = yPx;
    let best: DirectionalSample = noData;
    let nearest = Infinity;
    for (const { id, plane, exits } of borders) {
      const { a, b, c } = plane;
      const distance = distanceToTrianglePx(xPx, yPx, a, b, c);
      if (!Number.isFinite(distance) || distance > maxDistancePx || distance > nearest) continue;
      if (distance === nearest && best.status === 'EXTRAPOLATED' && id >= best.triangleId) continue;
      const w = barycentricWeightsUnclamped(xPx, yPx, plane, weights);
      if (!w) continue;
      for (const edge of exits) {
        // A a un poids négatif. Les deux autres poids donnent I sur BC
        // après normalisation par t = 1 - wA.
        const wb = w[(edge.opposite + 1) % 3], wc = w[(edge.opposite + 2) % 3];
        if (w[edge.opposite] >= 0 || wb < 0 || wc < 0) continue;
        const u = wc / (wb + wc);
        i.xPx = edge.b.xPx + u * (edge.c.xPx - edge.b.xPx);
        i.yPx = edge.b.yPx + u * (edge.c.yPx - edge.b.yPx);
        const length = Math.hypot(xPx - i.xPx, yPx - i.yPx);
        if (!Number.isFinite(length) || length > maxDistancePx) continue;
        if (visible && !visible(xPx, yPx, i)) continue;
        if (edges.some(other => other !== edge && meetsBorder(i, p, other))) continue;
        const rssi = w[0] * a.rssi + w[1] * b.rssi + w[2] * c.rssi;
        if (!Number.isFinite(rssi)) continue;
        estimate.status = 'EXTRAPOLATED';
        estimate.triangleId = id;
        estimate.rssi = rssi;
        best = estimate;
        nearest = distance;
        break;
      }
    }
    return best;
  }
  return { sample: (x: number, y: number) => ({ ...sampleBorrowed(x, y) }), sampleBorrowed, maxDistancePx };
}
