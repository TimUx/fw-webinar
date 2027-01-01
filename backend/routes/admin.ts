import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request } from 'express';
import multer from 'multer';
import type { AdminSettings } from '../../shared/types.ts';
import { logAudit } from '../audit.ts';
import { login, requireAdmin, setPassword } from '../auth.ts';
import { config } from '../config.ts';
import { readSetting, run, transaction, writeSetting } from '../db.ts';
import { parseDocument } from '../document.ts';
import { HttpError } from '../errors.ts';
import { addJob, isImporting } from '../jobs.ts';
import { isMailConfigured, queueInvitationMail, readSmtp, sendTestMail } from '../mail.ts';
import {
  getBuiltInDictionary, getNarrationStatus, isSpeechAvailable, pregenerate, synthesize
} from '../narration.ts';
import { addInvitation, deleteResult, getInvitation, listInvitations, listResults } from '../results.ts';
import {
  createWebinar, deleteWebinar, getAdminWebinar, getDraft, listWebinars, publishWebinar, saveDraft, setFlags,
  toPublicWebinar, webinarUploadDir
} from '../webinars.ts';
import { sendCues, sendNarration } from './narration.ts';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

const MB = 1024 * 1024;
const PENDING_DIR = path.join(config.uploadsDir, '.import');

/** Accept one file with an allowed extension. The stored name never comes from the browser. */
function upload(directory: (req: Request) => string, extensions: string[], maxSize: number) {
  return multer({
    defParamCharset: 'utf8', // Browsers send file names with umlauts as UTF-8
    limits: { fileSize: maxSize, files: 1 },
    storage: multer.diskStorage({
      destination: (req, _file, done) => {
        const dir = directory(req as Request);
        fs.mkdir(dir, { recursive: true }).then(() => done(null, dir), error => done(error, dir));
      },
      filename: (_req, file, done) => done(null, randomUUID() + path.extname(file.originalname).toLowerCase())
    }),
    fileFilter: (_req, file, done) => {
      if (extensions.includes(path.extname(file.originalname).toLowerCase().slice(1))) return done(null, true);
      done(new HttpError(400, `Erlaubt sind nur diese Dateien: ${extensions.join(', ')}`));
    }
  }).single('file');
}

const requireFile = (req: Request) => {
  if (!req.file) throw new HttpError(400, 'Es wurde keine Datei hochgeladen.');
  return req.file;
};
const user = (res: { locals: Record<string, unknown> }) => String(res.locals.username);
const requestUrl = (req: Request) => config.publicUrl || `${req.protocol}://${req.get('host')}`;

// ---------- Webinars ----------

adminRouter.get('/webinars', (_req, res) => { res.json(listWebinars()); });

adminRouter.post('/webinars', (req, res) => {
  const id = createWebinar(String(req.body?.title ?? '').trim().slice(0, 300) || 'Neues Webinar');
  logAudit('WEBINAR_CREATE', user(res), `Webinar erstellt: ${id}`);
  res.status(201).json(getAdminWebinar(id));
});

adminRouter.get('/webinars/:id', (req, res) => { res.json(getAdminWebinar(req.params.id)); });

adminRouter.put('/webinars/:id', (req, res) => {
  // The import would be overwritten by the state of the editor
  if (isImporting(req.params.id)) throw new HttpError(409, 'Der Import läuft noch.');
  const version = saveDraft(req.params.id, Number(req.body?.version), parseDocument(req.body?.draft));
  res.json({ version });
});

adminRouter.patch('/webinars/:id', (req, res) => {
  setFlags(req.params.id, req.body ?? {});
  logAudit('WEBINAR_UPDATE', user(res), `Sichtbarkeit geändert: ${req.params.id}`);
  const webinar = getAdminWebinar(req.params.id);
  if (webinar.active) pregenerate(webinar.draft.slides);
  res.json(webinar);
});

adminRouter.post('/webinars/:id/publish', (req, res) => {
  if (isImporting(req.params.id)) throw new HttpError(409, 'Der Import läuft noch.');
  const document = publishWebinar(req.params.id, Number(req.body?.version));
  pregenerate(document.slides);
  logAudit('WEBINAR_PUBLISH', user(res), `Webinar veröffentlicht: ${document.title}`);
  res.json(getAdminWebinar(req.params.id));
});

adminRouter.delete('/webinars/:id', async (req, res) => {
  if (isImporting(req.params.id)) throw new HttpError(409, 'Der Import läuft noch.');
  const title = await deleteWebinar(req.params.id);
  logAudit('WEBINAR_DELETE', user(res), `Webinar gelöscht: ${title}`);
  res.status(204).end();
});

adminRouter.post('/webinars/:id/import', upload(() => PENDING_DIR, ['pptx', 'pdf'], 200 * MB), async (req, res) => {
  const file = requireFile(req);
  const id = String(req.params.id);
  try {
    getAdminWebinar(id);
    if (isImporting(id)) throw new HttpError(409, 'Es läuft schon ein Import.');
  } catch (error) {
    await fs.rm(file.path, { force: true });
    throw error;
  }
  addJob('import', {
    file: file.path, originalName: file.originalname, replaceNotes: req.body?.replaceNotes === 'true'
  }, id);
  logAudit('FILE_IMPORT', user(res), `Import gestartet: ${file.originalname}`);
  res.status(202).json(getAdminWebinar(id));
});

const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const AUDIO_TYPES = ['mp3', 'm4a', 'ogg', 'wav', 'webm'];

const mediaUpload = (extensions: string[], maxSize: number) =>
  upload(req => path.join(webinarUploadDir(String(req.params.id)), 'media'), extensions, maxSize);
const sendMediaUrl = (req: Request, res: { status(code: number): { json(body: unknown): void } }) => {
  const { filename } = requireFile(req);
  res.status(201).json({ url: `/uploads/${encodeURIComponent(path.basename(String(req.params.id)))}/media/${filename}` });
};
adminRouter.param('id', (_req, _res, next, id) => {
  if (!/^[\w-]+$/.test(id)) throw new HttpError(404, 'Nicht gefunden');
  next();
});
adminRouter.post('/webinars/:id/images', mediaUpload(IMAGE_TYPES, 20 * MB), sendMediaUrl);
adminRouter.post('/webinars/:id/recordings', mediaUpload(AUDIO_TYPES, 50 * MB), sendMediaUrl);

// ---------- Preview and narration ----------

adminRouter.get('/webinars/:id/preview', (req, res) => {
  res.json(toPublicWebinar(req.params.id, getDraft(req.params.id)));
});
adminRouter.get('/webinars/:id/slides/:slideId/audio', (req, res) =>
  sendNarration(res, getDraft(req.params.id), req.params.slideId));
adminRouter.get('/webinars/:id/slides/:slideId/cues', (req, res) =>
  sendCues(req, res, getDraft(req.params.id), req.params.slideId));
adminRouter.get('/webinars/:id/narration', async (req, res) => {
  res.json(await getNarrationStatus(getDraft(req.params.id).slides));
});
/** Listen to any text, used to try out the pronunciation */
adminRouter.post('/speak', async (req, res) => {
  const text = String(req.body?.text ?? '').trim().slice(0, 20_000);
  if (!text) throw new HttpError(400, 'Der Text ist leer.');
  res.type('audio/mpeg').send((await synthesize(text)).audio);
});

// ---------- Invitations ----------

adminRouter.get('/webinars/:id/invitations', (req, res) => {
  res.json(listInvitations(req.params.id, requestUrl(req)));
});

adminRouter.post('/webinars/:id/invitations', (req, res) => {
  const { id } = req.params;
  const webinar = getAdminWebinar(id);
  const people = (Array.isArray(req.body?.people) ? req.body.people : []).map((person: Record<string, unknown>) => ({
    name: String(person?.name ?? '').trim().slice(0, 200), email: String(person?.email ?? '').trim().slice(0, 200)
  })) as { name: string; email: string }[];
  const wrong = people.find(({ name, email }) => !name || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email));
  if (people.length === 0 || people.length > 1000) throw new HttpError(400, 'Bitte 1 bis 1000 Personen angeben.');
  if (wrong) throw new HttpError(400, `Name oder E-Mail-Adresse fehlt: ${wrong.name} ${wrong.email}`);
  const known = new Set(listInvitations(id, '').map(({ email }) => email.toLowerCase()));
  const created = transaction(() => people.filter(({ email }) => {
    const isNew = !known.has(email.toLowerCase());
    known.add(email.toLowerCase());
    return isNew;
  }).map(({ name, email }) => addInvitation(id, name, email)));
  logAudit('INVITATION_CREATE', user(res), `${created.length} Einladungen für: ${webinar.draft.title}`);
  res.status(201).json({ created: created.length, skipped: people.length - created.length });
});

/** Send the mails to everybody in the list */
adminRouter.post('/webinars/:id/invitations/send', (req, res) => {
  if (!isMailConfigured()) throw new HttpError(422, 'Der E-Mail-Versand ist noch nicht eingerichtet.');
  const webinar = getAdminWebinar(req.params.id);
  if (!webinar.publishedAt || !webinar.active) {
    throw new HttpError(422, 'Das Webinar muss zuerst veröffentlicht und aktiv sein.');
  }
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(String)
    .filter((id: string) => getInvitation(webinar.id, id));
  ids.forEach((id: string) => queueInvitationMail(id, requestUrl(req)));
  logAudit('INVITATION_SEND', user(res), `${ids.length} Einladungen verschickt für: ${webinar.draft.title}`);
  res.status(202).json({ queued: ids.length });
});

adminRouter.delete('/webinars/:id/invitations/:invitationId', (req, res) => {
  run('DELETE FROM invitations WHERE id = ? AND webinar_id = ?', req.params.invitationId, req.params.id);
  res.status(204).end();
});

// ---------- Results ----------

adminRouter.get('/results', (_req, res) => { res.json(listResults()); });

adminRouter.delete('/results/:id', (req, res) => {
  const result = deleteResult(req.params.id);
  logAudit('RESULT_DELETE', user(res), `Ergebnis gelöscht: ${result.name} - ${result.webinar_title}`);
  res.status(204).end();
});

// ---------- Settings ----------

function readSettings(): AdminSettings {
  const { password, ...smtp } = readSmtp();
  return {
    headerTitle: readSetting('headerTitle', 'Webinar-Plattform'),
    logoPath: readSetting('logoPath', null),
    retentionMonths: readSetting('retentionMonths', 0),
    dictionary: readSetting('dictionary', {}),
    smtp: { ...smtp, hasPassword: Boolean(password) }
  };
}

adminRouter.get('/settings', async (_req, res) => {
  const [builtInDictionary, speechAvailable] = await Promise.all([getBuiltInDictionary(), isSpeechAvailable()]);
  res.json({ ...readSettings(), builtInDictionary, speechAvailable });
});

/** Every part is optional, only the given ones are changed */
adminRouter.patch('/settings', (req, res) => {
  const { headerTitle, retentionMonths, dictionary, smtp } = req.body ?? {};
  transaction(() => {
    if (headerTitle !== undefined) writeSetting('headerTitle', String(headerTitle).trim().slice(0, 200) || 'Webinar-Plattform');
    if (retentionMonths !== undefined) {
      const months = Number(retentionMonths);
      if (!Number.isInteger(months) || months < 0 || months > 600) throw new HttpError(400, 'Ungültige Löschfrist');
      writeSetting('retentionMonths', months);
    }
    if (dictionary !== undefined) {
      const entries = Object.entries(dictionary ?? {})
        .map(([word, spoken]) => [word.trim().slice(0, 100), String(spoken).trim().slice(0, 300)])
        .filter(([word, spoken]) => word && spoken);
      writeSetting('dictionary', Object.fromEntries(entries));
    }
    if (smtp !== undefined) {
      const current = readSmtp();
      writeSetting('smtp', {
        host: String(smtp.host ?? current.host).trim(),
        port: Number(smtp.port ?? current.port) || 587,
        username: String(smtp.username ?? current.username).trim(),
        password: smtp.password ? String(smtp.password) : current.password,
        from: String(smtp.from ?? current.from).trim(),
        recipient: String(smtp.recipient ?? current.recipient).trim(),
        rejectUnauthorized: smtp.rejectUnauthorized ?? current.rejectUnauthorized
      });
    }
  });
  logAudit('SETTINGS_UPDATE', user(res), `Einstellungen geändert: ${Object.keys(req.body ?? {}).join(', ')}`);
  res.json(readSettings());
});

adminRouter.post('/settings/logo', upload(() => config.assetsDir, IMAGE_TYPES, 5 * MB), (req, res) => {
  writeSetting('logoPath', `/assets/${requireFile(req).filename}`);
  logAudit('LOGO_UPLOAD', user(res), 'Logo geändert');
  res.json(readSettings());
});

adminRouter.delete('/settings/logo', (_req, res) => {
  writeSetting('logoPath', null);
  res.json(readSettings());
});

adminRouter.post('/settings/test-mail', async (req, res) => {
  try {
    await sendTestMail(String(req.body?.recipient ?? ''));
  } catch (error) {
    throw new HttpError(502, `Die E-Mail konnte nicht gesendet werden: ${(error as Error).message}`);
  }
  res.json({ sent: true });
});

adminRouter.put('/password', async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  // 403, because 401 would end the session in the browser
  if (!await login(user(res), String(currentPassword ?? ''))) {
    logAudit('PASSWORD_CHANGE_FAILED', user(res), 'Falsches aktuelles Passwort');
    throw new HttpError(403, 'Das aktuelle Passwort ist falsch.');
  }
  await setPassword(newPassword);
  logAudit('PASSWORD_CHANGE', user(res), 'Passwort geändert');
  // All sessions have ended, this one continues with a new token
  res.json({ token: await login(user(res), newPassword) });
});
