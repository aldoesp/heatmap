import { workspaceFetch } from './accountScope.js';
import { API_BASE } from './apiRead.js';
import type { HeatmapRenderInput, HeatmapRenderResult } from './heatmapRender.js';
import { heatmapRasterSize } from './heatmapRender.js';
import { rasterDigest } from './rasterDigest.js';

export async function readPreparedRaster(key: string, input: HeatmapRenderInput, signal: AbortSignal): Promise<HeatmapRenderResult | null> {
  if (input.metric !== 'rssi' || input.calculation !== 'regularized' || !input.showEstimated) return null;
  const response = await workspaceFetch(`${API_BASE}/api/v1/rasters/${rasterDigest(key)}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
  });
  if (response.status !== 200) return null;
  const { image, metadata } = await response.json();
  const size = heatmapRasterSize(input);
  if (image.width !== size.width || image.height !== size.height || !Array.isArray(image.contours)
    || !Array.isArray(metadata.meshes) || !Array.isArray(metadata.bssids) || !Array.isArray(metadata.uncoveredZones)) return null;
  const bytes = atob(image.data);
  if (bytes.length !== size.width * size.height * 4) return null;
  const data = new Uint8ClampedArray(bytes.length);
  for (let index = 0; index < bytes.length; index++) data[index] = bytes.charCodeAt(index);
  return { image: { ...image, data }, metadata, durationMs: 0 };
}
