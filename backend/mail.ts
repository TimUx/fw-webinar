import nodemailer from 'nodemailer';
import { createCertificate } from './certificate.ts';
import { config } from './config.ts';
import { get, readSetting, run } from './db.ts';
import type { JobHandler } from './jobs.ts';
import { addJob } from './jobs.ts';
import { getResult, invitationPath, type InvitationRow, type ResultRow } from './results.ts';
import { getPublished } from './webinars.ts';

export interface SmtpConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  from: string;
  recipient: string;
  rejectUnauthorized: boolean;
}

export const EMPTY_SMTP: SmtpConfig = {
  host: '', port: 587, username: '', password: '', from: '', recipient: '', rejectUnauthorized: true
};
export const readSmtp = (): SmtpConfig => ({ ...EMPTY_SMTP, ...readSetting<Partial<SmtpConfig>>('smtp', {}) });
export const isMailConfigured = () => Boolean(readSmtp().host);

interface Mail {
  to: string;
  subject: string;
  html: string;
  attachments?: { filename: string; content: Buffer }[];
}

async function send(mail: Mail): Promise<void> {
  const smtp = readSmtp();
  if (!smtp.host) throw new Error('Der E-Mail-Versand ist nicht eingerichtet.');
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465, // Other ports start unencrypted and switch to TLS
    ...(smtp.username && { auth: { user: smtp.username, pass: smtp.password } }),
    tls: { rejectUnauthorized: smtp.rejectUnauthorized },
    connectionTimeout: 20_000,
    socketTimeout: 60_000
  });
  await transport.sendMail({ ...mail, from: smtp.from || smtp.username });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);

function layout(heading: string, content: string): string {
  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1b1f23;line-height:1.5">
    <div style="border-left:8px solid #b3261e;padding:8px 20px">
      <p style="margin:0;color:#5b6166">${escapeHtml(readSetting('headerTitle', ''))}</p>
      <h1 style="margin:0;font-size:22px">${escapeHtml(heading)}</h1>
    </div>
    <div style="padding:16px 28px">${content}</div>
    <p style="padding:0 28px;color:#5b6166;font-size:12px">Diese E-Mail wurde automatisch erstellt.</p>
  </div>`;
}

const describeScore = (result: ResultRow) => (result.total_questions > 0
  ? `${result.score} von ${result.total_questions} Fragen richtig (${result.percentage} %)`
  : 'keine Lernkontrolle');
const formatDate = (date: string) => new Date(date).toLocaleString('de-DE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin'
});

async function createParticipantMail(result: ResultRow): Promise<Mail> {
  const passed = result.passed === 1;
  return {
    to: result.email,
    subject: `${passed ? 'Bestanden' : 'Nicht bestanden'}: ${result.webinar_title}`,
    html: layout(result.webinar_title, `
      <p>Hallo ${escapeHtml(result.name)},</p>
      <p>${passed
        ? 'du hast das Webinar erfolgreich abgeschlossen. Deine Teilnahmebescheinigung hängt an dieser E-Mail.'
        : 'die Lernkontrolle hat diesmal nicht gereicht. Du kannst das Webinar jederzeit wiederholen.'}</p>
      <p><strong>Lernkontrolle:</strong> ${describeScore(result)}<br>
      <strong>Abgeschlossen:</strong> ${formatDate(result.completed_at)}</p>
      <p style="color:#5b6166">Du hast bestätigt, dass du die Inhalte vollständig durchgearbeitet und verstanden hast.</p>`),
    ...(passed && { attachments: [{ filename: 'Teilnahmebescheinigung.pdf', content: await createCertificate(result) }] })
  };
}

function createAdminMail(result: ResultRow): Mail {
  const smtp = readSmtp();
  return {
    to: smtp.recipient || smtp.from || smtp.username,
    subject: `Neue Teilnahme: ${result.webinar_title} – ${result.name}`,
    html: layout('Neue Teilnahme', `
      <p><strong>Webinar:</strong> ${escapeHtml(result.webinar_title)}<br>
      <strong>Name:</strong> ${escapeHtml(result.name)}<br>
      <strong>E-Mail:</strong> ${escapeHtml(result.email)}<br>
      <strong>Ergebnis:</strong> ${result.passed ? 'bestanden' : 'nicht bestanden'}, ${describeScore(result)}<br>
      <strong>Zeitpunkt:</strong> ${formatDate(result.completed_at)}</p>`)
  };
}

function createInvitationMail(invitation: InvitationRow, baseUrl: string): Mail {
  const { document } = getPublished(invitation.webinar_id);
  const url = escapeHtml(baseUrl + invitationPath(invitation));
  return {
    to: invitation.email,
    subject: `Einladung: ${document.title}`,
    html: layout(document.title, `
      <p>Hallo ${escapeHtml(invitation.name)},</p>
      <p>du bist zu diesem Webinar eingeladen. Der Link ist persönlich, bitte gib ihn nicht weiter.</p>
      <p><a href="${url}" style="display:inline-block;background:#b3261e;color:#fff;padding:12px 20px;text-decoration:none">Webinar öffnen</a></p>
      <p style="font-size:12px;color:#5b6166">${url}</p>`)
  };
}

export const sendTestMail = (to: string) => send({
  to, subject: 'Test-E-Mail', html: layout('Test erfolgreich', '<p>Der E-Mail-Versand funktioniert.</p>')
});

/** Two jobs, so that a retry does not send the other mail again */
export function queueResultMails(resultId: string): void {
  if (!isMailConfigured()) return;
  addJob('mail', { kind: 'participant', resultId });
  addJob('mail', { kind: 'admin', resultId });
}

export const queueInvitationMail = (invitationId: string, requestUrl: string) =>
  addJob('mail', { kind: 'invitation', invitationId, baseUrl: config.publicUrl || requestUrl });

/** Job: send one mail */
export const sendQueuedMail: JobHandler = async payload => {
  if (payload.kind === 'invitation') {
    const invitation = get<InvitationRow>('SELECT * FROM invitations WHERE id = ?', String(payload.invitationId));
    if (!invitation) return 'Einladung wurde gelöscht';
    await send(createInvitationMail(invitation, String(payload.baseUrl)));
    run('UPDATE invitations SET sent_at = ? WHERE id = ?', new Date().toISOString(), invitation.id);
    return;
  }
  const result = getResult(String(payload.resultId));
  await send(payload.kind === 'admin' ? createAdminMail(result) : await createParticipantMail(result));
};
