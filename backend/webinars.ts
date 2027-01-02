import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AdminWebinar, PublicWebinar, WebinarDocument, WebinarSummary } from '../shared/types.ts';
import { config } from './config.ts';
import { all, get, run, transaction } from './db.ts';
import { emptyDocument, findPublishProblems } from './document.ts';
import { HttpError } from './errors.ts';
import { usedImageDirs } from './import/presentation.ts';
import { getLatestImport } from './jobs.ts';
import { renderContent } from './render.ts';

interface WebinarRow {
  id: string;
  draft: string;
  version: number;
  published: string | null;
  published_at: string | null;
  active: number;
  invite_only: number;
  source_file: string | null;
  created_at: string;
  updated_at: string;
}

const now = () => new Date().toISOString();
export const webinarUploadDir = (id: string) => path.join(config.uploadsDir, path.basename(id));

function getRow(id: string): WebinarRow {
  const row = get<WebinarRow>('SELECT * FROM webinars WHERE id = ?', id);
  if (!row) throw new HttpError(404, 'Webinar nicht gefunden');
  return row;
}

export function listWebinars(): WebinarSummary[] {
  const counts = new Map(all<{ webinar_id: string; count: number }>(
    'SELECT webinar_id, COUNT(*) AS count FROM results GROUP BY webinar_id').map(row => [row.webinar_id, row.count]));
  return all<WebinarRow>('SELECT * FROM webinars ORDER BY created_at DESC').map(row => {
    const draft = JSON.parse(row.draft) as WebinarDocument;
    return {
      id: row.id,
      title: draft.title,
      cover: draft.slides.find(slide => slide.image)?.image ?? null,
      slideCount: draft.slides.length,
      questionCount: draft.questions.length,
      active: row.active === 1,
      inviteOnly: row.invite_only === 1,
      publishedAt: row.published_at,
      hasChanges: row.draft !== row.published,
      updatedAt: row.updated_at,
      resultCount: counts.get(row.id) ?? 0
    };
  });
}

export function getAdminWebinar(id: string): AdminWebinar {
  const row = getRow(id);
  return {
    id: row.id,
    draft: JSON.parse(row.draft),
    version: row.version,
    active: row.active === 1,
    inviteOnly: row.invite_only === 1,
    publishedAt: row.published_at,
    hasChanges: row.draft !== row.published,
    sourceFile: row.source_file,
    importJob: getLatestImport(id)
  };
}

export function createWebinar(title: string): string {
  const id = crypto.randomUUID();
  run('INSERT INTO webinars (id, draft, created_at, updated_at) VALUES (?, ?, ?, ?)',
    id, JSON.stringify(emptyDocument(title)), now(), now());
  return id;
}

/** Store the draft. Fails if it was changed since the given version. Returns the new version. */
export function saveDraft(id: string, version: number, document: WebinarDocument): number {
  const { changes } = run(
    'UPDATE webinars SET draft = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?',
    JSON.stringify(document), now(), id, version);
  if (changes === 0) {
    getRow(id);
    throw new HttpError(409, 'Das Webinar wurde inzwischen an anderer Stelle geändert. Bitte neu laden.');
  }
  return version + 1;
}

/** Change the current draft in one step, used by the import */
export function updateDraft(id: string, sourceFile: string, change: (draft: WebinarDocument) => WebinarDocument): void {
  transaction(() => {
    const row = getRow(id);
    run('UPDATE webinars SET draft = ?, source_file = ?, version = version + 1, updated_at = ? WHERE id = ?',
      JSON.stringify(change(JSON.parse(row.draft))), sourceFile, now(), id);
  });
}

export function setFlags(id: string, flags: { active?: boolean; inviteOnly?: boolean }): void {
  getRow(id);
  if (typeof flags.active === 'boolean') run('UPDATE webinars SET active = ? WHERE id = ?', Number(flags.active), id);
  if (typeof flags.inviteOnly === 'boolean') {
    run('UPDATE webinars SET invite_only = ? WHERE id = ?', Number(flags.inviteOnly), id);
  }
}

export function publishWebinar(id: string, version: number): WebinarDocument {
  const row = getRow(id);
  if (row.version !== version) throw new HttpError(409, 'Das Webinar wurde inzwischen geändert. Bitte neu laden.');
  const draft = JSON.parse(row.draft) as WebinarDocument;
  const problems = findPublishProblems(draft);
  if (problems.length > 0) throw new HttpError(422, problems.join(' '), { problems });
  run('UPDATE webinars SET published = draft, published_at = ? WHERE id = ?', now(), id);
  cleanUpImages(id).catch(error => console.error('Old pictures could not be removed:', error));
  return draft;
}

/** Remove the pictures of imports that neither the draft nor the published version uses */
async function cleanUpImages(id: string): Promise<void> {
  const names = await fs.readdir(webinarUploadDir(id)).catch(() => [] as string[]);
  // Read after the directory, so that an import that has just finished is taken into account
  const row = getRow(id);
  if (getLatestImport(id)?.status === 'running') return;
  const used = usedImageDirs([row.draft, row.published].flatMap(json => (json ? JSON.parse(json).slides : [])));
  for (const name of names) {
    if (name.startsWith('import-') && !used.has(name)) {
      await fs.rm(path.join(webinarUploadDir(id), name), { recursive: true, force: true });
    }
  }
}

export async function deleteWebinar(id: string): Promise<string> {
  const { title } = JSON.parse(getRow(id).draft) as WebinarDocument;
  run('DELETE FROM webinars WHERE id = ?', id);
  await fs.rm(webinarUploadDir(id), { recursive: true, force: true });
  return title;
}

// ---------- Participants ----------

export interface PublishedWebinar { id: string; inviteOnly: boolean; document: WebinarDocument }

/** Unpublished and deactivated webinars are treated as if they did not exist */
export function getPublished(id: string): PublishedWebinar {
  const row = get<WebinarRow>('SELECT * FROM webinars WHERE id = ? AND active = 1 AND published IS NOT NULL', id);
  if (!row) throw new HttpError(404, 'Dieses Webinar gibt es nicht oder es ist nicht mehr verfügbar.');
  return { id: row.id, inviteOnly: row.invite_only === 1, document: JSON.parse(row.published!) };
}

export const getDraft = (id: string) => JSON.parse(getRow(id).draft) as WebinarDocument;

export function listPublished(): PublishedWebinar[] {
  return all<WebinarRow>(
    'SELECT * FROM webinars WHERE active = 1 AND published IS NOT NULL ORDER BY published_at DESC'
  ).map(row => ({ id: row.id, inviteOnly: row.invite_only === 1, document: JSON.parse(row.published!) }));
}

export const getQuizVersion = ({ questions }: WebinarDocument) =>
  createHash('sha256').update(JSON.stringify(questions)).digest('hex').slice(0, 16);

/** What participants may see. The solutions stay on the server. */
export function toPublicWebinar(
  id: string, document: WebinarDocument, participant: PublicWebinar['participant'] = null
): PublicWebinar {
  return {
    id,
    title: document.title,
    description: document.description,
    passPercent: document.passPercent,
    minSeconds: document.minSeconds,
    slides: document.slides.map(slide => ({
      id: slide.id,
      title: slide.title,
      image: slide.image,
      html: slide.content ? renderContent(slide.content) : null,
      note: slide.note
    })),
    questions: document.questions.map(({ id: questionId, question, answers }) => ({ id: questionId, question, answers })),
    quizVersion: getQuizVersion(document),
    participant
  };
}
