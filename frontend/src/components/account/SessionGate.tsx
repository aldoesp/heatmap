import { useEffect, useState } from 'react';
import App from '../../App';
import { authRequest, type AuthResult, type User } from '../../lib/auth';
import { invalidateApiReads } from '../../lib/apiRead';
import { setAccountScope } from '../../lib/accountScope';
import { refreshTheme } from '../../lib/theme';
import { AccountPage } from './AccountPage';

export function SessionGate() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    authRequest<{user: User | null}>('session').then(({user}) => {
      if (alive) { setAccountScope(user?.id ?? '', Boolean(user?.legacy)); refreshTheme(); setUser(user); setError(''); }
    }).catch(() => { if (alive) setError('Impossible de joindre le service de connexion.'); });
    const reload = () => location.reload();
    const changed = (e: StorageEvent) => { if (e.key === 'heatmap:session-change') reload(); };
    window.addEventListener('heatmap-session-expired', reload);
    window.addEventListener('storage', changed);
    return () => { alive = false; window.removeEventListener('storage',changed); window.removeEventListener('heatmap-session-expired',reload); };
  }, [attempt]);
  function authenticated(result: AuthResult) {
    invalidateApiReads('all');
    setAccountScope(result.user.id, Boolean(result.user.legacy));
    refreshTheme();
    setUser(result.user);
    setCode(result.recoveryCode || '');
    try { localStorage.setItem('heatmap:session-change', String(Date.now())); } catch { /* optional */ }
  }
  if (error) return <main className="page-shell"><p role="alert">{error}</p><button className="btn-secondary" onClick={() => setAttempt(n => n+1)}>Réessayer</button></main>;
  if (user === undefined) return <main className="page-shell" role="status">Vérification de la session…</main>;
  if (!user) return <AccountPage onAuthenticated={authenticated} />;
  if (code) return <main className="page-shell"><h1 className="page-title">Ton code de récupération</h1>
    <p>Conserve ce code pour réinitialiser ton mot de passe. Il est affiché une seule fois.</p>
    <code className="block my-4 break-all">{code}</code>
    <button className="btn-primary" onClick={() => setCode('')}>J’ai conservé mon code</button></main>;
  return <App user={user} />;
}
