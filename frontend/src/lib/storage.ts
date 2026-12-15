import { preferenceKey } from './accountScope.js';
const ACTIVE_PLAN_KEY = 'heatmap:activePlanId';
const activePlanListeners = new Set<() => void>();

export function subscribeActivePlan(listener: () => void): () => void {
  activePlanListeners.add(listener);
  return () => { activePlanListeners.delete(listener); };
}

/* ==========================================================================
   Plan actif : seul l'identifiant serveur est persisté localement.
   Le backend (SQLite) est la source de vérité pour tout le reste.
   ========================================================================== */

export function getActivePlanId(): string | null {
  try {
    return localStorage.getItem(preferenceKey(ACTIVE_PLAN_KEY));
  } catch {
    return null;
  }
}

export function setActivePlanId(id: string | null): void {
  try {
    const previous = getActivePlanId();
    if (id) localStorage.setItem(preferenceKey(ACTIVE_PLAN_KEY), id);
    else localStorage.removeItem(preferenceKey(ACTIVE_PLAN_KEY));
    if (getActivePlanId() !== previous) {
      for (const listener of activePlanListeners) listener();
    }
  } catch {
    /* stockage indisponible : on ignore */
  }
}

export function clearActivePlan(): void {
  setActivePlanId(null);
}

/* ==========================================================================
   Seuil RSSI de la page Relevés (part de points au-dessus du seuil).
   Valeur locale seulement ; défaut -70 dBm quand elle est absente/invalide.
   ========================================================================== */

const RSSI_THRESHOLD_KEY = 'heatmap:rssiThresholdDb';

export function getRssiThresholdDb(fallback: number): number {
  try {
    const raw = localStorage.getItem(preferenceKey(RSSI_THRESHOLD_KEY));
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function setRssiThresholdDb(value: number): void {
  try {
    localStorage.setItem(preferenceKey(RSSI_THRESHOLD_KEY), String(value));
  } catch {
    /* stockage indisponible : on ignore */
  }
}

/* ==========================================================================
   Migration depuis l'ancien format local (upload:plan).
   Utilisé une seule fois pour retrouver le plan actif si possible.
   ========================================================================== */

export function readLegacyPlanId(): string | null {
  try {
    const raw = localStorage.getItem(preferenceKey('upload:plan'));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { plan?: { id?: unknown } };
    return typeof parsed?.plan?.id === 'string' ? parsed.plan.id : null;
  } catch {
    return null;
  }
}
