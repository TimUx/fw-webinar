import { Router, type Request } from 'express';
import type { SubmitResponse } from '../../shared/types.ts';
import { logAudit } from '../audit.ts';
import { createCertificate } from '../certificate.ts';
import { readSetting } from '../db.ts';
import { HttpError } from '../errors.ts';
import { queueResultMails } from '../mail.ts';
import { getInvitation, getResultByToken, saveResult } from '../results.ts';
import { getPublished, getQuizVersion, listPublished, toPublicWebinar } from '../webinars.ts';
import { sendCues, sendNarration } from './narration.ts';

export const publicRouter = Router();

/** Find the webinar and check the personal invitation if there is one */
function open(req: Request<{ id: string }>) {
  const webinar = getPublished(req.params.id);
  const token = typeof req.query.einladung === 'string' ? req.query.einladung : '';
  const invitation = token ? getInvitation(webinar.id, token) : undefined;
  if (!invitation && (token || webinar.inviteOnly)) {
    throw new HttpError(403, 'Für dieses Webinar brauchst du einen gültigen persönlichen Einladungslink.');
  }
  return { ...webinar, invitation };
}

publicRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

publicRouter.get('/settings', (_req, res) => {
  res.json({ headerTitle: readSetting('headerTitle', 'Webinar-Plattform'), logoPath: readSetting('logoPath', null) });
});

publicRouter.get('/webinars', (_req, res) => {
  res.json(listPublished().filter(({ inviteOnly }) => !inviteOnly).map(({ id, document }) => ({
    id,
    title: document.title,
    description: document.description,
    cover: document.slides.find(slide => slide.image)?.image ?? null,
    slideCount: document.slides.length,
    questionCount: document.questions.length
  })));
});

publicRouter.get('/webinars/:id', (req, res) => {
  const { id, document, invitation } = open(req);
  res.json(toPublicWebinar(id, document, invitation ? { name: invitation.name, email: invitation.email } : null));
});

publicRouter.get('/webinars/:id/slides/:slideId/audio', (req, res) =>
  sendNarration(res, open(req).document, req.params.slideId));
publicRouter.get('/webinars/:id/slides/:slideId/cues', (req, res) =>
  sendCues(req, res, open(req).document, req.params.slideId));

publicRouter.post('/webinars/:id/results', (req, res) => {
  const { id, document, invitation } = open(req);
  const body = req.body ?? {};
  const name = (invitation?.name ?? String(body.name ?? '')).trim().slice(0, 200);
  const email = (invitation?.email ?? String(body.email ?? '')).trim().slice(0, 200);
  if (!name) throw new HttpError(400, 'Bitte gib deinen Namen an.');
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    throw new HttpError(400, 'Bitte gib eine gültige E-Mail-Adresse an.');
  }
  if (body.confirmed !== true) throw new HttpError(400, 'Bitte bestätige die Teilnahme.');
  if (typeof body.answers !== 'object' || body.answers === null) throw new HttpError(400, 'Die Antworten fehlen.');
  if (body.quizVersion !== getQuizVersion(document)) {
    throw new HttpError(409, 'Die Lernkontrolle wurde inzwischen geändert. Bitte beantworte die Fragen noch einmal.');
  }

  const result = saveResult(id, document, { name, email, answers: body.answers, invitationId: invitation?.id ?? null });
  queueResultMails(result.id);
  logAudit('WEBINAR_COMPLETE', email, `Webinar abgeschlossen: ${document.title} (${result.response.score}/${result.response.totalQuestions})`);
  res.status(201).json(result.response satisfies SubmitResponse);
});

publicRouter.get('/certificates/:token', async (req, res) => {
  const result = getResultByToken(req.params.token);
  if (!result) throw new HttpError(404, 'Diese Bescheinigung gibt es nicht.');
  const pdf = await createCertificate(result);
  res.type('application/pdf')
    .set('Content-Disposition', 'inline; filename="Teilnahmebescheinigung.pdf"')
    .set('Cache-Control', 'private, no-store')
    .send(pdf);
});
