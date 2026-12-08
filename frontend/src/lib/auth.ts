import { API_BASE } from './apiRead';
export type User = { id: string; name: string; email: string; legacy?: boolean | number };
export type AuthResult = { user: User; recoveryCode?: string };

export async function authRequest<T>(action: string, body?: Record<string, string>): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/auth/' + action, {
    credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Heatmap-Auth': '1' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Le service de connexion est indisponible.');
  }
  return response.status === 204 ? undefined as T : response.json();
}
