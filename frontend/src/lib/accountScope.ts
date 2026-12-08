let accountId = '';
export function setAccountScope(id: string, legacy = false) {
  accountId = id;
  if (!legacy) return;
  try {
    for (const key of ['heatmap:theme', 'heatmap:radiusPx', 'heatmap:activePlanId', 'upload:plan']) {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (localStorage.getItem(preferenceKey(key)) === null) localStorage.setItem(preferenceKey(key), value);
      localStorage.removeItem(key);
    }
  } catch { /* Les préférences sont facultatives. */ }
}
export function preferenceKey(key: string) { return accountId ? `account:${accountId}:${key}` : key; }

export async function workspaceFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (accountId) headers.set('X-Heatmap-Account', accountId);
  const response = await fetch(input, { ...init, headers, credentials: 'include' });
  if (accountId && (response.status === 401 || response.headers.get('X-Heatmap-Session') === 'changed')) {
    window.dispatchEvent(new Event('heatmap-session-expired'));
  }
  return response;
}
