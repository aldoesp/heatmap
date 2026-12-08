import { GEOMETRY_EPSILON_PX, segmentWithinPolygonPx, type PlanPixelPoint } from './polygon.js';
import { medianNearestNeighborDistancePx } from './triangulation.js';

function isConvex(polygon: readonly PlanPixelPoint[]) {
  let turn = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length], c = polygon[(i + 2) % polygon.length];
    const nextTurn = Math.sign((b.xPx - a.xPx) * (c.yPx - b.yPx) - (b.yPx - a.yPx) * (c.xPx - b.xPx));
    if (nextTurn && turn && nextTurn !== turn) return false;
    turn ||= nextTurn;
  }
  return true;
}

/** The endpoints already passed the same zone mask. */
export function zoneVisibility(polygon: readonly PlanPixelPoint[]) {
  if (isConvex(polygon)) return undefined;
  const edges = polygon.map((a, index) => {
    const b = polygon[(index + 1) % polygon.length];
    return { a, b, dx: b.xPx - a.xPx, dy: b.yPx - a.yPx,
      minX: Math.min(a.xPx, b.xPx), maxX: Math.max(a.xPx, b.xPx),
      minY: Math.min(a.yPx, b.yPx), maxY: Math.max(a.yPx, b.yPx) };
  });
  return (x: number, y: number, point: PlanPixelPoint) => {
    const eps = GEOMETRY_EPSILON_PX;
    const minX = Math.min(x, point.xPx) - eps, maxX = Math.max(x, point.xPx) + eps;
    const minY = Math.min(y, point.yPx) - eps, maxY = Math.max(y, point.yPx) + eps;
    const dx = point.xPx - x, dy = point.yPx - y;
    const queryTolerance = eps * (Math.abs(dx) + Math.abs(dy));
    let grazesBoundary = false;
    for (const edge of edges) {
      if (edge.minX > maxX || edge.maxX < minX || edge.minY > maxY || edge.maxY < minY) continue;
      const aSide = dx * (edge.a.yPx - y) - dy * (edge.a.xPx - x);
      const bSide = dx * (edge.b.yPx - y) - dy * (edge.b.xPx - x);
      if (Math.min(aSide, bSide) > queryTolerance || Math.max(aSide, bSide) < -queryTolerance) continue;

      const startSide = edge.dx * (y - edge.a.yPx) - edge.dy * (x - edge.a.xPx);
      const endSide = edge.dx * (point.yPx - edge.a.yPx) - edge.dy * (point.xPx - edge.a.xPx);
      const edgeTolerance = eps * (Math.abs(edge.dx) + Math.abs(edge.dy));
      if (Math.min(startSide, endSide) > edgeTolerance || Math.max(startSide, endSide) < -edgeTolerance) continue;
      if (Math.min(aSide, bSide) < -queryTolerance && Math.max(aSide, bSide) > queryTolerance
        && Math.min(startSide, endSide) < -edgeTolerance && Math.max(startSide, endSide) > edgeTolerance) return false;
      grazesBoundary = true;
    }
    // Retain the full polygon test for tangencies, collinear edges and boundary vertices.
    return !grazesBoundary || segmentWithinPolygonPx({ xPx: x, yPx: y }, point, polygon);
  };
}

export function buildLocalRssiSupport<T extends PlanPixelPoint>(
  points: readonly T[], visibility?: ReturnType<typeof zoneVisibility>, spacing?: number,
) {
  const h = spacing ?? medianNearestNeighborDistancePx(points);
  const radiusSquared = (2 * h) ** 2;

  function distanceSquared(x: number, y: number, point: T) {
    return (x - point.xPx) ** 2 + (y - point.yPx) ** 2;
  }

  function visible(x: number, y: number, point: T) {
    return !visibility || visibility(x, y, point);
  }

  return {
    radiusSquared,
    secondDistanceSquared(x: number, y: number) {
      let first = Infinity, second = Infinity;
      for (const point of points) {
        const distance = distanceSquared(x, y, point);
        if (distance >= radiusSquared || distance >= second || !visible(x, y, point)) continue;
        second = Math.max(first, distance);
        first = Math.min(first, distance);
      }
      return second;
    },
    nearest(x: number, y: number, count: number) {
      const neighbours: { point: T; distance: number }[] = [];
      for (const point of points) {
        const distance = distanceSquared(x, y, point);
        if (distance >= radiusSquared || (neighbours.length === count && distance >= neighbours[count - 1].distance)
          || !visible(x, y, point)) continue;
        const index = neighbours.findIndex(n => n.distance > distance);
        neighbours.splice(index < 0 ? neighbours.length : index, 0, { point, distance });
        if (neighbours.length > count) neighbours.pop();
      }
      return neighbours;
    },
  };
}
