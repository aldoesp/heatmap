import { assert, test } from 'vitest';
import { createDirectionalField } from './directionalRssi.js';
import { buildRssiMeshes } from './heatmapRssi.js';
import type { GeometryPoint, InterpolationMesh, Triangle } from './triangulation.js';
import type { HeatmapRow } from '../types/api.js';

function point(sourceId: string, xPx: number, yPx: number, rssi = -60): GeometryPoint {
  return { sourceId, xPx, yPx, rssi };
}
function face(id: string, a: GeometryPoint, b: GeometryPoint, c: GeometryPoint): Triangle {
  return { id, a, b, c, area2: Math.abs((b.xPx-a.xPx)*(c.yPx-a.yPx) - (c.xPx-a.xPx)*(b.yPx-a.yPx)), supported: true };
}
function mesh(...triangles: Triangle[]): InterpolationMesh {
  return { scope: { planId: 'plan', surveyId: null, frequency_mhz: 2412, bssid: '00:00:00:00:00:01', band: '2.4GHz' },
    width: 100, height: 100, triangles, supportThresholdPx: 30,
    points: [...new Set(triangles.flatMap(t => [t.a, t.b, t.c]))] };
}
const a = point('a', 0, 0, -45), b = point('b', 10, 0, -65), c = point('c', 5, 10, -75);
const abc = face('abc', a, b, c);
const field = createDirectionalField(mesh(abc));
const tip = point('tip', 0, 5);
const left = face('left', tip, point('low', 5, 0), point('high', 5, 10));
const right = face('right', point('tip2', 20, 5, -40), point('high2', 15, 10, -40), point('low2', 15, 0, -40));

test('mesure exacte à chacun des trois sommets', () => {
  for (const p of [a, b, c]) assert.deepEqual(field.sample(p.xPx, p.yPx), { status: 'MEASURED', rssi: p.rssi });
});
test('intérieur et arête utilisent le même interpolateur barycentrique', () => {
  for (const [x, y, rssi] of [[5, 5, -65], [5, 0, -55]]) {
    assert.deepEqual(field.sample(x, y), { status: 'INTERPOLATED', triangleId: 'abc', rssi });
  }
});
test('exemple demandé et profils issus de sommets différents', () => {
  // Le plan affine passe par A, B et C et a pour gradient (-2,-2).
  for (const [x, y] of [[12, 8], [0, 8], [12, 0]]) {
    const s = field.sample(x, y);
    assert.equal(s.status, 'EXTRAPOLATED');
    assert.ok(s.rssi !== null && Math.abs(s.rssi - (-45 - 2*x - 2*y)) < 1e-12);
  }
});
test('valeur affine brute sans écrêtage', () => {
  const f = createDirectionalField(mesh(abc), { maxDistancePx: 100 });
  const sample = f.sample(45, 4);
  assert.equal(sample.status, 'EXTRAPOLATED');
  assert.closeTo(sample.rssi!, -143, 1e-12);
});

test('deux profils traversant ABC et se prolongeant au même P', () => {
  // A vers P et le milieu de AB vers P sortent tous deux par BC (2x+y=20).
  for (const [x0, v0] of [[0, -45], [5, -55]]) {
    const fraction = (20 - 2*x0) / (2*(12-x0) + 8);
    const u = 8*fraction/10;
    const vi = (1-u)*b.rssi + u*c.rssi;
    assert.ok(Math.abs(v0 + (vi-v0)/fraction - field.sample(12, 8).rssi!) < 1e-12);
  }
});
test('limite inclusive sur IP, configurable et dépendante de la densité', () => {
  const f = createDirectionalField(mesh(left), { maxDistancePx: 5 });
  assert.equal(f.sample(10, 5).status, 'EXTRAPOLATED');
  assert.equal(f.sample(10.001, 5).status, 'NO_DATA');
  // En (12,8), la distance perpendiculaire au bord est inférieure à 5 px,
  // mais le prolongement oblique IP mesure environ 5,41 px.
  assert.equal(createDirectionalField(mesh(abc), { maxDistancePx: 5 }).sample(12, 8).status, 'NO_DATA');
  assert.equal(field.maxDistancePx, 10);
  const scaled = [a,b,c].map(p => ({ ...p, xPx: p.xPx*2, yPx: p.yPx*2 }));
  assert.equal(createDirectionalField(mesh(face('s', scaled[0], scaled[1], scaled[2]))).maxDistancePx, 20);
  assert.equal(createDirectionalField(mesh(abc), { maxDistancePx: 0 }).sample(5, 5).status, 'INTERPOLATED');
});
test('triangle le plus proche et égalité stable même en inversant le maillage', () => {
  for (const faces of [[left, right], [right, left]]) {
    const f = createDirectionalField(mesh(...faces), { maxDistancePx: 40 });
    for (const [x, triangle] of [[9, left], [10, left], [11, right]] as const) {
      assert.deepEqual(f.sample(x, 5), { status: 'EXTRAPOLATED', rssi: triangle.a.rssi, triangleId: triangle.id });
    }
    assert.equal(f.sample(16, 5).status, 'INTERPOLATED');
  }
});
test('seule la pente du triangle de sortie est prolongée', () => {
  const adjacent = face('next', left.c, left.b, point('far', 10, 10, -80));
  const f = createDirectionalField(mesh(left, adjacent), { maxDistancePx: 30 });
  assert.deepEqual(f.sample(10, 7), { status: 'EXTRAPOLATED', triangleId: 'next', rssi: -80 });
});
test('un autre îlot traversé invalide le rayon, même sans rayon valide depuis cet îlot', () => {
  const island = face('island', point('i', 10, 5), point('j', 8, 6), point('k', 8, 4));
  assert.equal(createDirectionalField(mesh(left, island), { maxDistancePx: 30 }).sample(15, 5).status, 'NO_DATA');
});
test('masque concave et trajet traversant une encoche', () => {
  const zone = { id: 'u', vertices: [[0,0],[20,0],[20,10],[12,10],[12,3],[7,3],[7,10],[0,10]]
    .map(([x,y]) => ({ x:x/100, y:y/100 })) };
  const m = { ...mesh(left), polygonId: zone.id };
  const f = createDirectionalField(m, { zone, maxDistancePx: 25 });
  assert.equal(f.sample(6,5).status, 'EXTRAPOLATED');
  assert.equal(f.sample(9,5).status, 'NO_DATA');
  assert.equal(f.sample(15,5).status, 'NO_DATA');
  assert.equal(createDirectionalField(m).sample(2,5).status, 'NO_DATA');
  assert.equal(createDirectionalField(m, { zone: { ...zone, id: 'autre' } }).sample(2,5).status, 'NO_DATA');
});
test('support insuffisant, alignement et arêtes non supportées', () => {
  for (const m of [mesh(), { ...mesh(), points: [a,b] }, mesh(face('flat', a,b,point('d',5,0))),
    mesh({ ...abc, supported: false })]) {
    assert.equal(createDirectionalField(m).sample(5,2).status, 'NO_DATA');
  }
  assert.equal(createDirectionalField({ ...mesh(), points:[a] }).sample(0,0).rssi, -45);
});
test('coordonnées invalides du pixel ou du triangle', () => {
  for (const [x,y] of [[NaN,1],[1,Infinity],[-1,0],[101,1]]) assert.equal(field.sample(x,y).status, 'NO_DATA');
  assert.equal(createDirectionalField(mesh(face('bad', a,b,point('bad', Infinity,5)))).sample(5,2).status, 'NO_DATA');
});
test('les maillages du constructeur conservent des champs indépendants', () => {
  const base: HeatmapRow = { plan_id: 'plan', survey_id: 's', scan_point_id: 'a', bssid: '00:00:00:00:00:01',
    bssid_name: '', ssid: '', x: 0, y: 0, rssi: -45, band: '2.4GHz', frequency_mhz: 2412, quality: 50 };
  const groups = [base, { ...base, survey_id: 'other' }, { ...base, frequency_mhz: 2437 },
    { ...base, bssid: '00:00:00:00:00:02' }];
  const rows = groups.flatMap((g,index) => [a,b,c].map(p => ({ ...g, scan_point_id: p.sourceId,
    x: p.xPx/100, y: p.yPx/100, rssi: p.rssi-index })));
  const { meshes } = buildRssiMeshes(rows, { id:'plan', width:100, height:100 });
  assert.deepEqual(meshes.map(m => createDirectionalField(m).sample(12,8).rssi).sort(), [-85,-86,-87,-88]);
});
