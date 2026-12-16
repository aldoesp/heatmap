import { buildTriangleSpatialGrid, type InterpolationMesh, type Triangle } from './triangulation.js';
import { buildZoneMask, triangleInsidePolygonPx } from './polygon.js';
import type { RssiPolygonConstraint } from './heatmapRssi.js';
export type TriangleIds = [string, string, string];
export interface MeshCorrection { key: string; fingerprint: string; triangles: TriangleIds[] | null; version: number }
export function meshKey(mesh: InterpolationMesh): string {
  const s = mesh.scope;
  return JSON.stringify([s.planId, s.surveyId, s.bssid.toLowerCase(), s.band, s.frequency_mhz, mesh.polygonId ?? null]);
}
export function meshFingerprint(mesh: InterpolationMesh, polygons: readonly RssiPolygonConstraint[]): string {
  return JSON.stringify([mesh.width, mesh.height, mesh.points.map(p => [p.sourceId, p.xPx, p.yPx]).sort((a,b) => String(a[0]).localeCompare(String(b[0]))), polygons.find(p => p.id === mesh.polygonId)?.vertices ?? null]);
}
const cross = (a: Triangle['a'], b: Triangle['a'], c: Triangle['a']) => (b.xPx-a.xPx)*(c.yPx-a.yPx)-(b.yPx-a.yPx)*(c.xPx-a.xPx);
function overlaps(a: Triangle, b: Triangle) {
  const av = [a.a,a.b,a.c], bv = [b.a,b.b,b.c];
  // Separating axis theorem: touching edges/vertices are allowed.
  return [...av.map((p,i) => [p,av[(i+1)%3]]), ...bv.map((p,i) => [p,bv[(i+1)%3]])].every(([p,q]) => {
    const dx = q.yPx-p.yPx, dy = p.xPx-q.xPx;
    const aa = av.map(v => v.xPx*dx+v.yPx*dy), bb = bv.map(v => v.xPx*dx+v.yPx*dy);
    return Math.min(Math.max(...aa),Math.max(...bb))-Math.max(Math.min(...aa),Math.min(...bb)) > 1e-7;
  });
}
export function correctedMesh(mesh: InterpolationMesh, ids: TriangleIds[], polygons: readonly RssiPolygonConstraint[]): InterpolationMesh {
  if (!Array.isArray(ids) || ids.length > 10000) throw new Error('Liste de triangles invalide.');
  const points = new Map(mesh.points.map(p => [p.sourceId,p]));
  const zone = polygons.find(p => p.id === mesh.polygonId);
  const mask = zone && buildZoneMask(zone.vertices,mesh.width,mesh.height);
  const triangles: Triangle[] = [];
  for (const triplet of ids) {
    if (!Array.isArray(triplet) || triplet.length !== 3 || new Set(triplet).size !== 3) throw new Error('Choisis trois mesures distinctes.');
    const vertices = triplet.map(id => points.get(id));
    if (vertices.some(p => !p)) throw new Error('Une mesure du triangle est indisponible.');
    const [a,b,c] = vertices as [Triangle['a'],Triangle['a'],Triangle['a']];
    const area = cross(a,b,c);
    if (Math.abs(area) <= 1e-8 * Math.max(1,mesh.width*mesh.height)) throw new Error('Les trois mesures sont alignées.');
    const t: Triangle = { id: [...triplet].sort().join(':'), a, b: area > 0 ? b : c, c: area > 0 ? c : b, area2: Math.abs(area), supported: Math.max(Math.hypot(a.xPx-b.xPx,a.yPx-b.yPx),Math.hypot(a.xPx-c.xPx,a.yPx-c.yPx),Math.hypot(b.xPx-c.xPx,b.yPx-c.yPx)) <= mesh.supportThresholdPx };
    if (mask && !triangleInsidePolygonPx(t.a,t.b,t.c,mask.pixels)) throw new Error('Le triangle sort de la zone.');
    if (triangles.some(other => overlaps(t,other))) throw new Error('Les triangles se recouvrent. Supprime le triangle voisin ou inverse la diagonale.');
    triangles.push(t);
  }
  return { ...mesh, triangles, preparedTriangles: undefined, spatialGrid: buildTriangleSpatialGrid(triangles,mesh.width,mesh.height) };
}
