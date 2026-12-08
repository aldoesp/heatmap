import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { accounts, accountDirectory, login, recover, register } from './auth/accounts.js';
import { createSession, revokeSession, sessionUserId } from './auth/sessions.js';
import { serveWorkspace } from './auth/workspaces.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();
const cookieName = 'hm_session_' + createHash('sha256').update(accountDirectory).digest('hex').slice(0, 16);
function token(req) {
  return (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}
export function currentUser(req) {
  const db = accounts();
  const id = sessionUserId(db, token(req));
  return id ? db.prepare('SELECT id,name,email,legacy FROM auth_users WHERE id=?').get(id) : null;
}
function cookieOptions(req) {
  return { path: '/', httpOnly: true, sameSite: 'lax', secure: req.secure || process.env.COOKIE_SECURE === 'true' };
}
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' ? process.env.CORS_ORIGIN : false,
  credentials: true, exposedHeaders: ['Content-Disposition','X-Heatmap-Revision','Retry-After','X-Heatmap-Session'] }));
app.use((_req,res,next) => { res.set('Cache-Control','private, no-store'); next(); });
app.get('/api/v1/health', (_req,res) => res.json({status:'ok'}));
const auth = express.Router();
auth.use(express.json({ limit: '8kb' }));
auth.use((req,res,next) => {
  if (req.method !== 'GET' && req.get('X-Heatmap-Auth') !== '1') return res.sendStatus(403);
  next();
});
auth.get('/session', (req,res) => {
  res.json({user: currentUser(req)});
});
auth.post('/logout', (req,res) => {
  revokeSession(accounts(), token(req));
  res.clearCookie(cookieName,cookieOptions(req)).sendStatus(204);
});
auth.use(rateLimit({windowMs: 15 * 60_000, limit: 25, skipSuccessfulRequests: false,
  message: {error: 'Trop de tentatives. Réessaie dans 15 minutes.'}, standardHeaders:'draft-8', legacyHeaders:false}));
for (const [route, action] of [['register',register], ['login',async body => ({user:await login(body)})], ['recover',recover]]) {
  auth.post('/' + route, async (req,res) => {
    const result = await action(req.body || {});
    const db = accounts();
    revokeSession(db,token(req));
    const session = createSession(db,result.user.id);
    res.cookie(cookieName,session.token,{...cookieOptions(req), expires:new Date(session.expiresAt)});
    res.status(route === 'register' ? 201 : 200).json(result);
  });
}
app.use('/api/v1/auth', auth);
app.use((req,res,next) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({error:'Connecte-toi pour accéder à ton espace.'});
  if ((req.get('X-Heatmap-Account') || !['GET','HEAD','OPTIONS'].includes(req.method)) && req.get('X-Heatmap-Account') !== user.id) {
    return res.set('X-Heatmap-Session','changed').status(403).json({error:'La session a changé. Recharge la page.'});
  }
  return serveWorkspace(user,req,res,next);
});
app.use(errorHandler);
export default app;
