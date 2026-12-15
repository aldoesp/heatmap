import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bestRowPerPoint,
  bestRssiValues,
  buildBestPerPointCsv,
  buildPlanStatsCsv,
  clampRssiThreshold,
  duplicatePointGroups,
  duplicatePointIds,
  medianOf,
  rssiPointStats,
} from '../src/lib/surveyStats.js';
import { buildCommonRadioMeshes } from '../src/lib/commonRadioMesh.js';
import { buildRssiMeshes } from '../src/lib/heatmapRssi.js';
import type { HeatmapRow } from '../src/types/api.js';

const B1 = 'aa:bb:cc:dd:ee:01';
const B2 = 'aa:bb:cc:dd:ee:02';

function row(partial: Partial<HeatmapRow>): HeatmapRow {
  return {
    scan_point_id: 'p1',
    plan_id: 'plan',
    survey_id: 's1',
    x: 0.1,
    y: 0.2,
    bssid: B1,
    bssid_name: B1,
    ssid: 'WiFi',
    band: '5GHz',
    frequency_mhz: 5180,
    rssi: -60,
    quality: 50,
    ...partial,
  } as HeatmapRow;
}

test('meilleur RSSI par point : maximum tous BSSID confondus, égalité déterministe', () => {
  const rows = [
    row({ scan_point_id: 'p1', bssid: B2, rssi: -80 }),
    row({ scan_point_id: 'p1', bssid: B1, rssi: -50 }),
    row({ scan_point_id: 'p2', bssid: B2, rssi: -70 }),
    row({ scan_point_id: 'p2', bssid: B1, rssi: -70 }),
    row({ scan_point_id: 'p3', bssid: B1, rssi: Number.NaN }),
  ];
  const best = bestRowPerPoint(rows);
  assert.equal(best.get('p1')?.rssi, -50);
  assert.equal(best.get('p1')?.bssid, B1);
  /* Même RSSI : le plus petit BSSID gagne, quel que soit l'ordre d'arrivée. */
  assert.equal(best.get('p2')?.bssid, B1);
  assert.equal(best.has('p3'), false);
  assert.deepEqual(bestRssiValues(rows), [-50, -70]);
});

test('statistiques par point : moyenne, médiane, min, max et part >= seuil', () => {
  const stats = rssiPointStats([-50, -70, -70, -90], -70);
  assert.deepEqual(stats, {
    count: 4,
    average: -70,
    median: -70,
    min: -90,
    max: -50,
    countAtOrAboveThreshold: 3,
    percentAtOrAboveThreshold: 75,
  });
  assert.equal(medianOf([-80, -60]), -70);
  assert.equal(medianOf([-42]), -42);
  assert.equal(medianOf([]), null);
  assert.deepEqual(rssiPointStats([], -70), {
    count: 0,
    average: null,
    median: null,
    min: null,
    max: null,
    countAtOrAboveThreshold: 0,
    percentAtOrAboveThreshold: null,
  });
});

test('seuil : défaut -70 et bornes [-127, 0]', () => {
  assert.equal(clampRssiThreshold(Number.NaN), -70);
  assert.equal(clampRssiThreshold(-200), -127);
  assert.equal(clampRssiThreshold(12), 0);
  assert.equal(clampRssiThreshold(-70.4), -70);
});

test('doublons probables : ensembles BSSID→RSSI identiques uniquement', () => {
  const rows = [
    row({ scan_point_id: 'a', bssid: B1, rssi: -50 }),
    row({ scan_point_id: 'a', bssid: B2, rssi: -80 }),
    /* Même ensemble que a, ordre et casse différents. */
    row({ scan_point_id: 'b', bssid: B2.toUpperCase(), rssi: -80 }),
    row({ scan_point_id: 'b', bssid: B1.toUpperCase(), rssi: -50 }),
    /* RSSI différent sur un BSSID : pas un doublon. */
    row({ scan_point_id: 'c', bssid: B1, rssi: -51 }),
    row({ scan_point_id: 'c', bssid: B2, rssi: -80 }),
    row({ scan_point_id: 'd', bssid: B1, rssi: -50 }),
    /* Point sans mesure exploitable : jamais signalé. */
    row({ scan_point_id: 'e', bssid: B1, rssi: Number.NaN }),
  ];
  assert.deepEqual(duplicatePointGroups(rows), [['a', 'b']]);
  assert.deepEqual([...duplicatePointIds(rows)].sort(), ['a', 'b']);
});

test('export CSV stats par plan', () => {
  const csv = buildPlanStatsCsv([
    { plan: 'Salon, étage 1', bestValues: [-50, -90] },
    { plan: 'Vide', bestValues: [] },
  ], -70);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines[0], 'plan,nb_points,rssi_moyen,mediane,min,max,nb_points_>=seuil,pourcentage');
  assert.equal(lines[1], '"Salon, étage 1",2,-70.00,-70.00,-90,-50,1,50.0');
  assert.equal(lines[2], 'Vide,0,,,,,0,');
});

test('export CSV meilleur RSSI par point', () => {
  const rows = [
    row({ scan_point_id: 'p1', x: 0.25, y: 0.5, bssid: B2, bssid_name: 'Bureau', band: '2.4GHz', rssi: -85 }),
    row({ scan_point_id: 'p1', x: 0.25, y: 0.5, bssid: B1, bssid_name: 'AP "Salon"', band: '5GHz', rssi: -45 }),
    row({ scan_point_id: 'p2', x: 0.75, y: 0.5, bssid: B2, bssid_name: 'Bureau', band: '2.4GHz', rssi: -70 }),
  ];
  const lines = buildBestPerPointCsv('Plan A', rows).trimEnd().split('\n');
  assert.equal(lines[0], 'plan,point_id,x,y,best_rssi,best_bssid,best_ap_name,bande');
  assert.equal(lines[1], `Plan A,p1,0.25,0.5,-45,${B1},"AP ""Salon""",5GHz`);
  assert.equal(lines[2], `Plan A,p2,0.75,0.5,-70,${B2},Bureau,2.4GHz`);
});

/*
 * Point 5 — mode « Tous » de la carte vs SurveyCard.
 *
 * Les marqueurs et le panneau de stats de la carte utilisent bestPerPoint,
 * construit comme bestRowPerPoint ci-dessus. En revanche la SURFACE en mode
 * par défaut (« Séparé par radio ») n'interpole pas les meilleurs par point :
 * buildRssiMeshes crée un maillage Delaunay par (survey, BSSID, bande,
 * fréquence), puis le raster garde le RSSI le plus fort des maillages qui se
 * chevauchent. Avec 2 points par radio, aucun triangle par radio n'existe
 * alors que le maillage commun « toutes radios » — qui lui collabe au
 * meilleur par point comme SurveyCard — relie les 4 points.
 */
test('carte Tous séparée par radio ≠ meilleur par point ; maillage commun = meilleur par point', () => {
  const plan = { id: 'plan', width: 40, height: 40 };
  const rows = [
    row({ plan_id: 'plan', scan_point_id: 'p1', x: 0.1, y: 0.1, bssid: B1, rssi: -50 }),
    row({ plan_id: 'plan', scan_point_id: 'p2', x: 0.9, y: 0.1, bssid: B1, rssi: -60 }),
    row({ plan_id: 'plan', scan_point_id: 'p3', x: 0.9, y: 0.9, bssid: B2, rssi: -70 }),
    row({ plan_id: 'plan', scan_point_id: 'p4', x: 0.1, y: 0.9, bssid: B2, rssi: -55 }),
  ];
  assert.equal(buildRssiMeshes(rows, plan).meshes.length, 0);

  const common = buildCommonRadioMeshes(rows, plan, []).meshes;
  assert.equal(common.length, 1);
  const best = bestRowPerPoint(rows);
  for (const point of common[0].points) {
    assert.equal(point.rssi, best.get(point.sourceId)?.rssi);
  }
});
