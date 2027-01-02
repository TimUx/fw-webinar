import { Router } from 'express';
import { logAudit } from '../audit.ts';
import { isSetupRequired, login, setPassword } from '../auth.ts';
import { HttpError } from '../errors.ts';

export const authRouter = Router();

authRouter.get('/status', (_req, res) => {
  res.json({ setupRequired: isSetupRequired() });
});

authRouter.post('/login', async (req, res) => {
  const { username, password } = req.body ?? {};
  const token = await login(String(username ?? ''), String(password ?? ''));
  if (!token) {
    logAudit('LOGIN_FAILED', req.ip, `Fehlgeschlagener Login-Versuch: ${String(username).slice(0, 100)}`);
    throw new HttpError(401, 'Benutzername oder Passwort ist falsch.');
  }
  logAudit('LOGIN_SUCCESS', String(username), 'Erfolgreicher Login');
  res.json({ token });
});

/** Only possible as long as no password exists */
authRouter.post('/setup', async (req, res) => {
  await setPassword(req.body?.password, { onlyIfUnset: true });
  logAudit('SETUP', req.ip, 'Admin-Passwort wurde eingerichtet');
  res.json({ token: await login('admin', req.body.password) });
});
