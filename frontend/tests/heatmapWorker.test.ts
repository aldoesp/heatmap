import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHeatmapRender, prepareHeatmapProbe, type HeatmapRenderInput } from '../src/lib/heatmapRender.js';
import { createHeatmapSession, type HeatmapWorkerPort, type HeatmapWorkerRequest, type HeatmapWorkerResponse } from '../src/lib/heatmapWorkerClient.js';
import { buildRssiMeshes } from '../src/lib/heatmapRssi.js';
import { buildRegularizedRssiField, fitRegularizedRssi } from '../src/lib/regularizedRssi.js';
import { rasterizeRegularizedRssi } from '../src/lib/regularizedRaster.js';
import { rasterizeRssiMeshes } from '../src/lib/heatmapRaster.js';
import { buildColourLut, DEFAULT_HEATMAP_COLOURS, lutColourForRssi } from '../src/lib/heatmapColours.js';
import type { HeatmapRow } from '../src/types/api.js';

const row = (x: number, y: number, rssi: number): HeatmapRow => ({
  scan_point_id: `${x}:${y}`, plan_id: 'p', survey_id: null, x, y, rssi,
  bssid: 'aa:bb:cc:dd:ee:01', bssid_name: 'AP', ssid: 'Test', band: '5GHz', frequency_mhz: 5180, quality: 60,
});
const input = (extra: Partial<HeatmapRenderInput> = {}): HeatmapRenderInput => ({
  metric: 'rssi', calculation: 'regularized', plan: { id: 'p', width: 40, height: 30 },
  measurements: [row(.1, .1, -55), row(.9, .1, -75), row(.1, .9, -60), row(.9, .9, -85)],
  points: [], polygons: [], apPositions: [], accessPoints: [], radius: 10,
  bands: [{ min: 50, color: '#10b981' }, { min: -Infinity, color: '#ef4444' }],
  lut: buildColourLut(DEFAULT_HEATMAP_COLOURS), showEstimated: true, ...extra,
});

describe('calcul transféré dans le worker', () => {
  it('expose les vrais triangles dans le repère Leaflet avec leur support et leur radio', () => {
    const data = input({ calculation: 'hybrid', measurements: [
      ...input().measurements,
      ...input().measurements.map(p => ({ ...p, bssid: 'aa:bb:cc:dd:ee:02' })),
    ] });
    const expected = buildRssiMeshes(data.measurements, data.plan, { polygons: data.polygons }).meshes;
    const actual = createHeatmapRender(data).metadata.meshes;
    assert.equal(actual.length, expected.length);
    assert.ok(actual.length >= 2);
    expected.forEach((mesh, i) => {
      assert.deepEqual(actual[i].scope, mesh.scope);
      assert.equal(actual[i].polygonId, mesh.polygonId ?? null);
      mesh.triangles.forEach((triangle, j) => {
        assert.equal(actual[i].triangles[j].supported, triangle.supported);
        assert.deepEqual(actual[i].triangles[j].vertices,
          [triangle.a, triangle.b, triangle.c].map(p => [p.yPx, p.xPx]));
      });
    });
    assert.deepEqual(createHeatmapRender(input({ metric: 'speed' })).metadata.meshes, []);
    assert.deepEqual(createHeatmapRender(input({ measurements: [] })).metadata.meshes, []);
  });

  it('conserve les pixels, isolignes, zones et valeurs de la sonde du calcul régularisé', () => {
    const data = input({ polygons: [{ id: 'zone', vertices: [{ x: .05, y: .05 }, { x: .95, y: .05 }, { x: .95, y: .95 }, { x: .05, y: .95 }] }] });
    const meshes = buildRssiMeshes(data.measurements, data.plan, { polygons: data.polygons }).meshes;
    const field = buildRegularizedRssiField(data.measurements, data.plan, data.polygons, meshes);
    const anchored = { ...field, sample(x: number, y: number) {
      const measured = data.measurements.find(row =>
        Math.round(row.x * 39) === Math.round(x / 40 * 39)
        && Math.round((1 - row.y) * 29) === Math.round((1 - y / 30) * 29));
      return measured
        ? { status: 'MEASURED' as const, rssi: measured.rssi, confidence: 1 }
        : field.sample(x, y);
    } };
    const expected = rasterizeRegularizedRssi(anchored, 40, 30, 40, 30, data.lut);
    const actual = createHeatmapRender(data);
    assert.deepEqual(actual.image, expected);
    for (const [x, y] of [[0, 0], [10, 10], [30, 20]]) assert.deepEqual(actual.sample(x, y), field.sample(x, y));
    assert.deepEqual(actual.metadata.bssids, ['aa:bb:cc:dd:ee:01']);
    assert.deepEqual(actual.metadata.uncoveredZones, []);
  });

  it('conserve le rendu hybride sans zones et gère un maillage vide', () => {
    const data = input({ calculation: 'hybrid' });
    const meshes = buildRssiMeshes(data.measurements, data.plan).meshes;
    const expected = rasterizeRssiMeshes(meshes, 40, 30, 40, 30, data.lut, .75);
    assert.ok(expected);
    for (const measurement of data.measurements) {
      const index = Math.round((1 - measurement.y) * 29) * 40 + Math.round(measurement.x * 39);
      expected.data.set(lutColourForRssi(data.lut, measurement.rssi), index * 4);
    }
    assert.deepEqual(createHeatmapRender(data).image.data, expected.data);
    assert.equal(createHeatmapRender(input({ calculation: 'hybrid', measurements: [] })).image.coveredPixels, 0);
  });

  it('respecte les bandes de débit, le masque et les coordonnées image', () => {
    const data = input({ metric: 'speed', points: [{ x: .5, y: .75, value: 100 }],
      polygons: [{ id: 'upper', vertices: [{ x: 0, y: .5 }, { x: 1, y: .5 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }] });
    const render = createHeatmapRender(data);
    const top = (7 * 40 + 20) * 4, bottom = (25 * 40 + 20) * 4;
    assert.deepEqual([...render.image.data.slice(top, top + 4)], [16, 185, 129, 191]);
    assert.equal(render.image.data[bottom + 3], 0);
    assert.deepEqual(render.sample(20, 20), { status: 'NO_DATA', rssi: null });
  });

  it('utilise 512 px par défaut et la limite demandée pour l’export', () => {
    const plan = { id: 'p', width: 1200, height: 600 };
    const display = createHeatmapRender(input({ plan, calculation: 'hybrid' }));
    const exported = createHeatmapRender(
      input({ plan, calculation: 'hybrid', maxRasterDimension: 1024 }),
    );
    assert.deepEqual(
      [display.image.width, display.image.height],
      [512, 256],
    );
    assert.deepEqual(
      [exported.image.width, exported.image.height],
      [1024, 512],
    );
  });

  it('garde les quatre voisins les plus proches pour un grand relevé colinéaire', () => {
    const nodes = Array.from({ length: 20 }, (_, x) => ({ x, y: 0, value: -40 - x * 2 }));
    assert.ok(Math.abs(fitRegularizedRssi(nodes, 100)(3.5, 0)! + 47) < 1e-10);
  });
});

describe('priorité des mesures sur la carte et dans les exports', () => {
  const plan = { id: 'p', width: 600, height: 120 };
  const at = (x: number, y: number, rssi: number, bssid: string) =>
    ({ ...row(x / plan.width, y / plan.height, rssi), bssid });
  const localRadio = '02:00:00:00:00:01';
  const remoteRadio = '02:00:00:00:00:02';
  const local = [
    at(32.3, 29.4, -72, localRadio), at(90.3, 29.4, -76, localRadio), at(32.3, 87.4, -80, localRadio),
  ];
  const remote = [
    at(150.3, 29.4, -55, remoteRadio), at(160.3, 29.4, -55, remoteRadio), at(150.3, 39.4, -55, remoteRadio),
  ];
  const isolated = at(32.3, 29.4, -79, '02:00:00:00:00:03');
  const polygons = [{ id: 'zone', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }];

  it('rejette une projection distante dans les trois modes', () => {
    for (const calculation of ['hybrid', 'regularized', 'idw'] as const) {
      const probe = prepareHeatmapProbe(input({ calculation, plan, polygons, measurements: remote }));
      assert.equal(probe(32.3, 29.4).status, 'NO_DATA');
    }
  });

  it('IDW refuse les raccourcis qui sortent d’une zone concave', () => {
    const concave = [{ id: 'u', vertices: [
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: .6, y: 1 },
      { x: .6, y: .2 }, { x: .4, y: .2 }, { x: .4, y: 1 }, { x: 0, y: 1 },
    ] }];
    const options = { calculation: 'idw' as const, plan: { ...plan, width: 100, height: 100 },
      measurements: [row(.65, .55, -70), row(.65, .75, -60)] };
    const evaluate = prepareHeatmapProbe(input({ ...options, polygons: concave }));
    const local = evaluate(67, 65);
    assert.equal(local.status, 'EXTRAPOLATED');
    assert.ok(local.rssi !== null && local.rssi >= -70 && local.rssi <= -60);
    assert.equal(evaluate(35, 65).status, 'NO_DATA');
    assert.equal(prepareHeatmapProbe(input(options))(35, 65).status, 'EXTRAPOLATED');
    const hidden = createHeatmapRender(input({ ...options, polygons: concave, showEstimated: false }));
    assert.equal(hidden.image.coveredPixels, 2);
  });

  it('rejette un triangle trop grand sans polygone dans la sonde et le raster', () => {
    const data = input({ calculation: 'hybrid', plan: { ...plan, width: 101, height: 101 },
      measurements: [row(.1, .1, -55), row(.11, .1, -50), row(.8, .8, -82)] });
    const render = createHeatmapRender(data);
    assert.equal(render.sample(30.2, 30).status, 'NO_DATA');
    assert.equal(render.image.data[(70 * 101 + 30) * 4 + 3], 0);
  });

  for (const calculation of ['hybrid', 'regularized', 'idw'] as const) {
    it(calculation + ' conserve le relevé et sa couleur à chaque résolution, avec et sans filtre radio', () => {
      for (const maxRasterDimension of [512, 2048]) {
        for (const measurements of [[...remote, isolated, ...local], [isolated]]) {
          for (const zones of [polygons, []]) {
            const data = input({ calculation, plan, polygons: zones, measurements, maxRasterDimension, showEstimated: false });
            const render = createHeatmapRender(data);
            const expected = measurements.length === 1 ? isolated : local[0];
            const sample = render.sample(32.3, 29.4);
            assert.equal(sample.status, 'MEASURED');
            assert.equal(sample.rssi, expected.rssi);
            assert.equal(sample.source?.bssid, expected.bssid);
            assert.deepEqual(prepareHeatmapProbe(data)(32.3, 29.4), sample);
            const { width, height, data: pixels } = render.image;
            const index = Math.round((1 - expected.y) * (height - 1)) * width + Math.round(expected.x * (width - 1));
            assert.deepEqual([...pixels.slice(index * 4, index * 4 + 4)], lutColourForRssi(data.lut, expected.rssi));
          }
        }
      }
    });

    it(calculation + ' privilégie le triangle local et identifie les estimations en dehors', () => {
      const near = at(50, 41, -45, '02:00:00:00:00:04');
      for (const measurements of [[near, ...remote, ...local], [...local, ...remote, near]]) {
        const probe = prepareHeatmapProbe(input({ calculation, plan, polygons, measurements }));
        const between = probe(49, 40);
        assert.equal(between.status, 'INTERPOLATED');
        assert.equal(between.source?.bssid, localRadio);
        assert.equal(probe(31, 29).status, 'EXTRAPOLATED');
      }
    });
  }
});

class FakeWorker implements HeatmapWorkerPort {
  onmessage: HeatmapWorkerPort['onmessage'] = null;
  onerror: HeatmapWorkerPort['onerror'] = null;
  sent: HeatmapWorkerRequest[] = [];
  terminated = false;
  postMessage(message: HeatmapWorkerRequest) { this.sent.push(message); }
  terminate() { this.terminated = true; }
  receive(data: HeatmapWorkerResponse) { this.onmessage?.({ data }); }
}

describe('cycle de vie du worker', () => {
  it('ignore un résultat ancien après changement de filtre', () => {
    const port = new FakeWorker(); let ready = 0;
    const session = createHeatmapSession(port, input(), () => ready++, assert.fail);
    const queued = port.onmessage!;
    session.dispose();
    queued({ data: { type: 'ready', result: createHeatmapRender(input()) } });
    assert.equal(ready, 0);
    assert.equal(port.terminated, true);
  });

  it('associe les réponses de sonde même si elles arrivent dans un autre ordre', async () => {
    const port = new FakeWorker();
    const session = createHeatmapSession(port, input(), () => {}, assert.fail);
    port.receive({ type: 'ready', result: createHeatmapRender(input()) });
    const first = session.sample(1, 1), second = session.sample(2, 2);
    port.receive({ type: 'sample', id: 2, sample: { status: 'INTERPOLATED', rssi: -80, confidence: 1 } });
    port.receive({ type: 'sample', id: 1, sample: { status: 'INTERPOLATED', rssi: -60, confidence: 1 } });
    assert.equal((await first).rssi, -60); assert.equal((await second).rssi, -80);
    session.dispose();
  });

  it('termine les requêtes en attente à la fermeture et ne relance aucun travail', async () => {
    const port = new FakeWorker();
    const session = createHeatmapSession(port, input(), () => {}, assert.fail);
    port.receive({ type: 'ready', result: createHeatmapRender(input()) });
    const pending = session.sample(2, 2);
    session.dispose();
    assert.equal((await pending).status, 'NO_DATA');
    const count = port.sent.length;
    assert.equal((await session.sample(3, 3)).status, 'NO_DATA');
    assert.equal(port.sent.length, count);
  });

  it('signale les erreurs du worker et libère les requêtes de sonde', async () => {
    const port = new FakeWorker(); let message = '';
    const session = createHeatmapSession(port, input(), () => {}, error => { message = error; });
    port.receive({ type: 'ready', result: createHeatmapRender(input()) });
    const pending = session.sample(2, 2);
    port.onerror!({ message: 'worker unavailable' });
    assert.equal((await pending).status, 'NO_DATA');
    assert.equal(message, 'worker unavailable'); assert.equal(port.terminated, true);
  });

  it('demande un raster d’export séparé sans remplacer le rendu interactif', async () => {
    const port = new FakeWorker();
    const session = createHeatmapSession(port, input(), () => {}, assert.fail);
    port.receive({ type: 'ready', result: createHeatmapRender(input()) });
    const promise = session.renderForExport(input({ maxRasterDimension: 2048 }));
    const request = port.sent.find((message) => message.type === 'export');
    assert.ok(request && request.type === 'export');
    assert.equal(request.input.maxRasterDimension, 2048);
    const exported = createHeatmapRender(input());
    port.receive({ type: 'export', id: request.id, result: exported });
    assert.deepEqual((await promise).image.data, exported.image.data);
    port.receive({
      type: 'sample',
      id: 999,
      sample: { status: 'INTERPOLATED', rssi: -60, confidence: 1 },
    });
    session.dispose();
  });

  it('isole les erreurs d’export et rejette les exports interrompus', async () => {
    const port = new FakeWorker();
    const session = createHeatmapSession(port, input(), () => {}, assert.fail);
    const failed = session.renderForExport(input());
    const failedRequest = port.sent.find((message) => message.type === 'export');
    assert.ok(failedRequest && failedRequest.type === 'export');
    port.receive({
      type: 'export-error',
      id: failedRequest.id,
      message: 'mémoire insuffisante',
    });
    await assert.rejects(failed, /mémoire insuffisante/);

    const interrupted = session.renderForExport(input());
    session.dispose();
    await assert.rejects(interrupted, /Export interrompu/);
  });
});

it('directionnel : la sonde, le raster hachuré et le masque suivent la même pente', () => {
  const data = input({ calculation: 'directional', plan: { id: 'p', width: 21, height: 21 },
    measurements: [row(0,0,-45), row(.5,0,-65), row(.25,.5,-75)] });
  const visible = createHeatmapRender(data);
  const hidden = createHeatmapRender({ ...data, showEstimated: false });
  const probe = prepareHeatmapProbe(data);
  const sample = probe(12*21/20, 8*21/20);
  assert.equal(sample.status, 'EXTRAPOLATED');
  assert.equal(sample.rssi, -85);
  assert.deepEqual(sample, visible.sample(12*21/20, 8*21/20));
  const offset = (8*21 + 12)*4;
  const colour = lutColourForRssi(data.lut, -93);
  assert.equal(visible.image.data[offset], Math.round(colour[0]*.75 + 255*.25));
  assert.ok(visible.image.data[offset+3] > 0);
  assert.equal(hidden.image.data[offset+3], 0);
  assert.equal(prepareHeatmapProbe({ ...data, directionalMaxDistancePx: 0 })(12*21/20, 8*21/20).status, 'NO_DATA');
});

it('Delaunay interpole toutes les faces et extrapole près des bords', () => {
  const measurements = [row(.1, .1, -80), row(.2, .1, -60), row(.1, .9, -40)];
  const data = input({ calculation: 'delaunay', measurements, plan: { id: 'p', width: 101, height: 101 } });
  const render = createHeatmapRender(data);
  assert.equal(render.metadata.meshes[0].triangles[0].supported, false);
  const probe = prepareHeatmapProbe(data);
  const sample = probe(.125 * 101, .3 * 101);
  assert.equal(sample.status, 'INTERPOLATED');
  assert.ok(Math.abs(sample.rssi! + 65) < 1e-8);
  assert.equal(probe(.15 * 101, .09 * 101).status, 'EXTRAPOLATED');
  const alpha = (91 * 101 + 15) * 4 + 3;
  assert.ok(render.image.data[alpha] > 0);
  assert.equal(createHeatmapRender({ ...data, showEstimated: false }).image.data[alpha], 0);
  assert.equal(probe(.9 * 101, .9 * 101).status, 'NO_DATA');
  assert.equal(render.image.data[(10 * 101 + 90) * 4 + 3], 0);
  assert.ok(render.image.coveredPixels > 0);
  assert.equal(createHeatmapRender({ ...data, measurements: measurements.slice(1) }).image.coveredPixels, 0);
});
