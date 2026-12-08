import { preferenceKey } from './accountScope.js';
import { useSyncExternalStore } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const THEME_KEY = 'heatmap:theme';
const LIGHT_QUERY = '(prefers-color-scheme: light)';
const listeners = new Set<() => void>();

function readMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(preferenceKey(THEME_KEY));
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    /* stockage indisponible */
  }
  return 'system';
}

function readSystem(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
}

let mode: ThemeMode = readMode();
let systemTheme: ResolvedTheme = readSystem();

export function resolveTheme(next: ThemeMode = mode): ResolvedTheme {
  return next === 'system' ? systemTheme : next;
}

export function applyTheme(theme: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function emit(): void {
  applyTheme(resolveTheme());
  for (const listener of listeners) listener();
}

export function getThemeSnapshot(): ResolvedTheme {
  return resolveTheme();
}

export function getThemeModeSnapshot(): ThemeMode {
  return mode;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setThemeMode(next: ThemeMode): void {
  mode = next;
  try {
    localStorage.setItem(preferenceKey(THEME_KEY), next);
  } catch {
    /* stockage indisponible */
  }
  emit();
}

export function toggleTheme(): void {
  setThemeMode(resolveTheme() === 'dark' ? 'light' : 'dark');
}

export function refreshTheme() { mode = readMode(); emit(); }

function init(): void {
  if (typeof window === 'undefined') return;
  applyTheme(resolveTheme());

  const media = window.matchMedia?.(LIGHT_QUERY);
  media?.addEventListener?.('change', () => {
    systemTheme = media.matches ? 'light' : 'dark';
    if (mode === 'system') emit();
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== preferenceKey(THEME_KEY)) return;
    mode = readMode();
    emit();
  });
}

init();

export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeSnapshot);
  const themeMode = useSyncExternalStore(subscribeTheme, getThemeModeSnapshot, getThemeModeSnapshot);
  return { theme, mode: themeMode, setMode: setThemeMode, toggle: toggleTheme };
}
