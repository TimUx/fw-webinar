import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Slide, TiptapNode, WebinarDocument } from '../shared/types.ts';
import { config } from './config.ts';
import { readSetting, run, transaction, writeSetting } from './db.ts';
import { emptyDocument } from './document.ts';
import { LEGACY_KEY } from './import/presentation.ts';
import { newToken } from './results.ts';

interface LegacySlide { title?: string; content?: unknown; speakerNote?: string }
interface LegacyWebinar {
  id: string; title: string; pptxFile?: string | null; isActive?: boolean; createdAt?: string; updatedAt?: string;
  slides?: LegacySlide[]; questions?: { question: string; answers: string[]; correctAnswer: number }[];
}
interface LegacyResult {
  id?: string; webinarId?: string; webinarTitle?: string; participantName?: string; participantEmail?: string;
  score?: number; totalQuestions?: number; percentage?: number; passed?: boolean; confirmed?: boolean;
  answers?: unknown; completedAt?: string;
}

function readJson<T>(name: string): T | null {
  const file = path.join(config.dataDir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) as T : null;
}

const toText = (text: string): TiptapNode => ({
  type: 'doc',
  content: text.split(/\n+/).filter(Boolean).map(line => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }))
});

function parseContent(content: unknown): TiptapNode | null {
  if (!content) return null;
  if (typeof content === 'object') return content as TiptapNode;
  try {
    return JSON.parse(String(content));
  } catch {
    return toText(String(content).replace(/<[^>]+>/g, '\n').trim());
  }
}

/** Slides that only consist of one picture were imported as screenshot */
function findSinglePicture(content: TiptapNode | null): string | null {
  let nodes = content?.content ?? [];
  if (nodes.length === 1 && nodes[0].type === 'paragraph') nodes = nodes[0].content ?? [];
  const source = nodes.length === 1 && nodes[0].type === 'image' ? nodes[0].attrs?.src : null;
  return typeof source === 'string' && source.startsWith('/uploads/') ? source : null;
}

function convertSlide(slide: LegacySlide, index: number): Slide {
  const content = parseContent(slide.content);
  const image = findSinglePicture(content);
  return {
    id: randomUUID(),
    title: slide.title ?? '',
    image,
    content: image ? null : content ?? toText(''),
    note: slide.speakerNote ?? '',
    noteSource: 'manual',
    recording: null,
    sourceKey: image ? `${LEGACY_KEY}${index}` : null,
    sourceText: null
  };
}

const convertWebinar = (webinar: LegacyWebinar): WebinarDocument => ({
  ...emptyDocument(webinar.title),
  slides: (webinar.slides ?? []).map(convertSlide),
  questions: (webinar.questions ?? []).map(({ question, answers, correctAnswer }) =>
    ({ id: randomUUID(), question, answers, correctAnswer }))
});

/**
 * Take over the JSON files of version 1.x. They are only read, so that it is
 * possible to go back to 1.x.
 */
export function importLegacyData(): void {
  if (readSetting('legacyImportedAt', null)) return;
  const webinars = readJson<{ webinars?: LegacyWebinar[] }>('webinars.json')?.webinars ?? [];
  const results = readJson<{ results?: LegacyResult[] }>('results.json')?.results ?? [];
  const settings = readJson<{ headerTitle?: string; logoPath?: string | null }>('settings.json');
  const smtp = readJson<Record<string, unknown>>('smtp.json');
  const users = readJson<{ admin?: { username?: string; passwordHash?: string } }>('users.json');

  transaction(() => {
    for (const webinar of webinars) {
      const document = JSON.stringify(convertWebinar(webinar));
      const createdAt = webinar.createdAt ?? new Date().toISOString();
      const updatedAt = webinar.updatedAt ?? createdAt;
      run(`INSERT INTO webinars (id, draft, published, published_at, active, source_file, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, webinar.id, document, document, updatedAt,
      Number(webinar.isActive !== false), webinar.pptxFile || null, createdAt, updatedAt);
    }
    const ids = new Set<string>();
    for (const result of results) {
      // 1.x used the time as id, results of the same millisecond share one
      const id = result.id && !ids.has(result.id) ? result.id : randomUUID();
      ids.add(id);
      run(`INSERT INTO results (id, webinar_id, webinar_title, name, email, score, total_questions, percentage,
          passed, confirmed, answers, completed_at, certificate_token)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, result.webinarId ?? '', result.webinarTitle ?? '', result.participantName ?? '', result.participantEmail ?? '',
      result.score ?? 0, result.totalQuestions ?? 0, result.percentage ?? 0, Number(result.passed === true),
      Number(result.confirmed === true), JSON.stringify(result.answers ?? []),
      result.completedAt ?? new Date(0).toISOString(), newToken());
    }
    if (settings) {
      writeSetting('headerTitle', settings.headerTitle || 'Webinar-Plattform');
      writeSetting('logoPath', settings.logoPath ?? null);
    }
    if (smtp) {
      const { host, port, username, password, from, recipient, rejectUnauthorized } = smtp;
      writeSetting('smtp', { host, port, username, password, from, recipient, rejectUnauthorized });
    }
    if (users?.admin?.passwordHash) {
      writeSetting('admin', { username: users.admin.username || 'admin', passwordHash: users.admin.passwordHash });
    }
    writeSetting('legacyImportedAt', new Date().toISOString());
  });
  if (webinars.length + results.length > 0) {
    console.log(`Daten aus Version 1.x übernommen: ${webinars.length} Webinare, ${results.length} Ergebnisse`);
  }
}
