import { randomBytes, randomUUID } from 'node:crypto';
import type { Invitation, Result, SubmitResponse, WebinarDocument } from '../shared/types.ts';
import { all, get, readSetting, run } from './db.ts';
import { HttpError } from './errors.ts';

export interface ResultRow {
  id: string;
  webinar_id: string;
  webinar_title: string;
  invitation_id: string | null;
  name: string;
  email: string;
  score: number;
  total_questions: number;
  percentage: number;
  passed: number;
  confirmed: number;
  completed_at: string;
  certificate_token: string;
}

export const newToken = () => randomBytes(18).toString('base64url');
export const certificateUrl = (row: ResultRow) => (row.passed ? `/api/certificates/${row.certificate_token}` : null);

export interface Submission {
  name: string;
  email: string;
  answers: Record<string, number>;
  invitationId: string | null;
}

/** Evaluate the answers and store the result */
export function saveResult(
  webinarId: string, document: WebinarDocument, submission: Submission
): { id: string; response: SubmitResponse } {
  const correct = Object.fromEntries(document.questions.map(question =>
    [question.id, submission.answers[question.id] === question.correctAnswer]));
  const score = Object.values(correct).filter(Boolean).length;
  const totalQuestions = document.questions.length;
  // Without questions the confirmation is sufficient
  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 100;
  // Compare exactly, a rounded percentage must not decide
  const passed = totalQuestions === 0 || score * 100 >= document.passPercent * totalQuestions;

  const id = randomUUID();
  run(`INSERT INTO results (id, webinar_id, webinar_title, invitation_id, name, email, score, total_questions,
      percentage, passed, confirmed, answers, completed_at, certificate_token)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  id, webinarId, document.title, submission.invitationId, submission.name, submission.email, score, totalQuestions,
  percentage, Number(passed), JSON.stringify(submission.answers), new Date().toISOString(), newToken());
  return { id, response: { score, totalQuestions, percentage, passed, correct, certificateUrl: certificateUrl(getResult(id)) } };
}

export function getResult(id: string): ResultRow {
  const row = get<ResultRow>('SELECT * FROM results WHERE id = ?', id);
  if (!row) throw new HttpError(404, 'Ergebnis nicht gefunden');
  return row;
}

export const getResultByToken = (token: string) =>
  get<ResultRow>('SELECT * FROM results WHERE certificate_token = ? AND passed = 1', token);

export function listResults(): Result[] {
  return all<ResultRow>('SELECT * FROM results ORDER BY completed_at DESC').map(row => ({
    id: row.id,
    webinarId: row.webinar_id,
    webinarTitle: row.webinar_title,
    name: row.name,
    email: row.email,
    score: row.score,
    totalQuestions: row.total_questions,
    percentage: row.percentage,
    passed: row.passed === 1,
    confirmed: row.confirmed === 1,
    completedAt: row.completed_at,
    certificateUrl: certificateUrl(row)
  }));
}

export function deleteResult(id: string): ResultRow {
  const row = getResult(id);
  run('DELETE FROM results WHERE id = ?', id);
  return row;
}

/** Delete results that are older than configured. Returns the number of deleted results. */
export function deleteExpiredResults(today = new Date()): number {
  const months = readSetting('retentionMonths', 0);
  if (!(months > 0)) return 0;
  const limit = new Date(today);
  limit.setMonth(limit.getMonth() - months);
  return Number(run('DELETE FROM results WHERE completed_at < ?', limit.toISOString()).changes);
}

// ---------- Invitations ----------

export interface InvitationRow {
  id: string; webinar_id: string; name: string; email: string; created_at: string; sent_at: string | null;
}

export const invitationPath = (row: Pick<InvitationRow, 'id' | 'webinar_id'>) =>
  `/w/${encodeURIComponent(row.webinar_id)}?einladung=${row.id}`;

export const getInvitation = (webinarId: string, id: string) =>
  get<InvitationRow>('SELECT * FROM invitations WHERE id = ? AND webinar_id = ?', id, webinarId);

export function addInvitation(webinarId: string, name: string, email: string): string {
  const id = newToken();
  run('INSERT INTO invitations (id, webinar_id, name, email, created_at) VALUES (?, ?, ?, ?, ?)',
    id, webinarId, name, email, new Date().toISOString());
  return id;
}

export function listInvitations(webinarId: string, baseUrl: string): Invitation[] {
  // The best attempt counts
  return all<InvitationRow & { completed_at: string | null; passed: number | null }>(`
    SELECT i.*, MAX(r.passed) AS passed, r.completed_at FROM invitations i
    LEFT JOIN results r ON r.invitation_id = i.id
    WHERE i.webinar_id = ? GROUP BY i.id ORDER BY i.name COLLATE NOCASE`, webinarId
  ).map(row => ({
    id: row.id,
    name: row.name,
    email: row.email,
    url: baseUrl + invitationPath(row),
    createdAt: row.created_at,
    sentAt: row.sent_at,
    completedAt: row.completed_at,
    passed: row.passed === null ? null : row.passed === 1
  }));
}
