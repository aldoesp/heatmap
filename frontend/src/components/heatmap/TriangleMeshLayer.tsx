import { useMemo } from 'react';
import { Pane, Polyline } from 'react-leaflet';
import type { HeatmapMesh } from '../../lib/heatmapRender';

/** Coordinates come directly from the render's meshes, in Leaflet [y, x] order. */
export function TriangleMeshLayer({ meshes }: { meshes: HeatmapMesh[] }) {
  const groups = useMemo(() => [true, false].map(supported => ({
    supported,
    paths: meshes.flatMap(mesh => mesh.triangles
      .filter(triangle => triangle.supported === supported)
      .map(triangle => [...triangle.vertices, triangle.vertices[0]])),
  })), [meshes]);
  return <Pane name="heatmap-triangles" style={{ zIndex: 410, pointerEvents: 'none' }}>
    {groups.filter(group => group.paths.length).map(group => <Polyline
      key={String(group.supported)} positions={group.paths} interactive={false}
      pathOptions={{ color: '#17212b', weight: 1.5, opacity: .85,
        dashArray: group.supported ? undefined : '5 5', fill: false }}
    />)}
  </Pane>;
}
