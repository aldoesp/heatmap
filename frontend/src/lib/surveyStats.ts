import type { HeatmapRow } from '../types/api.js';
import { average } from './signal.js';

/** Seuil RSSI par défaut (dBm) pour la part de points au-dessus du seuil. */
export const DEFAULT_RSSI_THRESHOLD_DB = -70;

/** Ramène un seuil saisi à la plage RSSI plausible [-127, 0] dBm. */
export function clampRssiThreshold(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RSSI_THRESHOLD_DB;
  return Math.min(0, Math.max(-127, Math.round(value)));
}

/**
 * Meilleure ligne par point de scan : celle dont le RSSI est le plus élevé.
 *
 * C'est la même réduction que `summarize()` pour `avgRssi` (page Relevés) et
 * que `bestPerPoint` de la carte : l'API renvoie une ligne par (point, BSSID)
 * avec déjà le RSSI maximal par BSSID, on ne garde que la plus forte par
 * point. À égalité de RSSI, le plus petit BSSID gagne pour que le résultat
 * soit déterministe (la valeur retenue est identique de toute façon).
 */
export function bestRowPerPoint(rows: readonly HeatmapRow[]): Map<string, HeatmapRow> {
  const best = new Map<string, HeatmapRow>();
  for (const row of rows) {
    if (!Number.isFinite(row.rssi)) continue;
    const prev = best.get(row.scan_point_id);
    if (
      prev === undefined
      || row.rssi > prev.rssi
      || (row.rssi === prev.rssi && row.bssid < prev.bssid)
    ) {
      best.set(row.scan_point_id, row);
    }
  }
  return best;
}

/** Une valeur RSSI par point ayant une mesure : le « meilleur RSSI par point ». */
export function bestRssiValues(rows: readonly HeatmapRow[]): number[] {
  return [...bestRowPerPoint(rows).values()].map((row) => row.rssi);
}

export function medianOf(values: readonly number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 === 1
    ? finite[mid]
    : (finite[mid - 1] + finite[mid]) / 2;
}

export type RssiPointStats = {
  /** Nombre de points avec un meilleur RSSI (dénominateur de la moyenne). */
  count: number;
  average: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  countAtOrAboveThreshold: number;
  /** Part des points >= seuil, en pourcentage (0–100), null si aucun point. */
  percentAtOrAboveThreshold: number | null;
};

export function rssiPointStats(
  values: readonly number[],
  thresholdDb: number,
): RssiPointStats {
  const finite = values.filter((v) => Number.isFinite(v));
  const countAtOrAboveThreshold = finite.filter((v) => v >= thresholdDb).length;
  return {
    count: finite.length,
    average: average(finite),
    median: medianOf(finite),
    min: finite.length ? Math.min(...finite) : null,
    max: finite.length ? Math.max(...finite) : null,
    countAtOrAboveThreshold,
    percentAtOrAboveThreshold: finite.length
      ? (countAtOrAboveThreshold / finite.length) * 100
      : null,
  };
}

/**
 * Groupes de points dont l'ensemble (BSSID → RSSI) est strictement identique.
 *
 * Deux points réellement distincts ne devraient pas voir exactement les mêmes
 * BSSID avec exactement les mêmes RSSI : c'est la signature d'un scan rejoué
 * depuis un cache. L'ensemble utilisé est celui des lignes heatmap (meilleur
 * RSSI par point et par BSSID, BSSID blacklistés exclus). Les points sans
 * aucune mesure (ensemble vide) ne sont jamais signalés.
 */
export function duplicatePointGroups(rows: readonly HeatmapRow[]): string[][] {
  const byPoint = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!Number.isFinite(row.rssi)) continue;
    const bssid = row.bssid.trim().toLowerCase();
    if (!bssid) continue;
    let entries = byPoint.get(row.scan_point_id);
    if (!entries) {
      entries = new Map();
      byPoint.set(row.scan_point_id, entries);
    }
    const prev = entries.get(bssid);
    if (prev === undefined || row.rssi > prev) entries.set(bssid, row.rssi);
  }

  const bySignature = new Map<string, string[]>();
  for (const [pointId, entries] of byPoint) {
    if (entries.size === 0) continue;
    const signature = JSON.stringify(
      [...entries.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    const group = bySignature.get(signature);
    if (group) group.push(pointId);
    else bySignature.set(signature, [pointId]);
  }
  return [...bySignature.values()].filter((group) => group.length > 1);
}

/** Tous les points impliqués dans un groupe de doublons probables. */
export function duplicatePointIds(rows: readonly HeatmapRow[]): Set<string> {
  return new Set(duplicatePointGroups(rows).flat());
}

/* ------------------------------- Exports CSV ------------------------------ */

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',');
}

function formatNumber(value: number | null, decimals: number): string {
  return value === null ? '' : value.toFixed(decimals);
}

export type PlanStatsCsvInput = {
  plan: string;
  bestValues: readonly number[];
};

/**
 * Une ligne par plan : nb_points (points avec un meilleur RSSI), moyenne,
 * médiane, min, max de ces meilleurs RSSI, nombre et pourcentage de points
 * >= seuil. Les statistiques d'un plan sans mesure sont laissées vides.
 */
export function buildPlanStatsCsv(
  plans: readonly PlanStatsCsvInput[],
  thresholdDb: number,
): string {
  const header = [
    'plan', 'nb_points', 'rssi_moyen', 'mediane', 'min', 'max',
    'nb_points_>=seuil', 'pourcentage',
  ];
  const lines = plans.map(({ plan, bestValues }) => {
    const stats = rssiPointStats(bestValues, thresholdDb);
    return csvLine([
      plan,
      stats.count,
      formatNumber(stats.average, 2),
      formatNumber(stats.median, 2),
      stats.min ?? '',
      stats.max ?? '',
      stats.countAtOrAboveThreshold,
      formatNumber(stats.percentAtOrAboveThreshold, 1),
    ]);
  });
  return [header.join(','), ...lines].join('\n') + '\n';
}

/**
 * Une ligne par point avec mesure : coordonnées, meilleur RSSI du point et
 * la borne (BSSID, nom, bande) qui l'a produit.
 */
export function buildBestPerPointCsv(plan: string, rows: readonly HeatmapRow[]): string {
  const header = [
    'plan', 'point_id', 'x', 'y', 'best_rssi', 'best_bssid', 'best_ap_name', 'bande',
  ];
  const lines = [...bestRowPerPoint(rows).values()].map((row) => csvLine([
    plan,
    row.scan_point_id,
    row.x,
    row.y,
    row.rssi,
    row.bssid,
    row.bssid_name || row.bssid,
    row.band,
  ]));
  return [header.join(','), ...lines].join('\n') + '\n';
}
