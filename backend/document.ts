import { randomUUID } from 'node:crypto';
import type { Question, Slide, TiptapNode, WebinarDocument } from '../shared/types.ts';
import { HttpError } from './errors.ts';

const MAX_SLIDES = 500;
const MAX_QUESTIONS = 200;
export const MAX_ANSWERS = 8;

export const emptyDocument = (title: string): WebinarDocument => ({
  title, description: '', slides: [], questions: [], passPercent: 70, minSeconds: 10
});

const invalid = (message: string): never => { throw new HttpError(400, message); };
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, maxLength: number) => String(value ?? '').slice(0, maxLength);
const uploadUrl = (value: unknown) =>
  typeof value === 'string' && /^\/uploads\/[^\\]+$/.test(value) && !value.includes('..') ? value : null;
const number = (value: unknown, min: number, max: number, fallback: number) => {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

function parseSlide(value: unknown): Slide {
  if (!isObject(value)) return invalid('Ungültige Folie');
  return {
    id: text(value.id, 64) || randomUUID(),
    title: text(value.title, 300),
    image: uploadUrl(value.image),
    content: isObject(value.content) && value.content.type === 'doc' ? value.content as unknown as TiptapNode : null,
    note: text(value.note, 20_000),
    noteSource: value.noteSource === 'notes' || value.noteSource === 'slide' ? value.noteSource : 'manual',
    recording: uploadUrl(value.recording),
    sourceKey: typeof value.sourceKey === 'string' ? value.sourceKey : null,
    sourceText: typeof value.sourceText === 'string' ? value.sourceText : null
  };
}

function parseQuestion(value: unknown): Question {
  if (!isObject(value) || !Array.isArray(value.answers)) return invalid('Ungültige Frage');
  const answers = value.answers.slice(0, MAX_ANSWERS).map(answer => text(answer, 1000));
  return {
    id: text(value.id, 64) || randomUUID(),
    question: text(value.question, 2000),
    answers,
    correctAnswer: number(value.correctAnswer, 0, Math.max(0, answers.length - 1), 0)
  };
}

const hasDuplicates = (items: { id: string }[]) => new Set(items.map(({ id }) => id)).size !== items.length;

/** Check the document sent by the editor and drop everything unknown */
export function parseDocument(value: unknown): WebinarDocument {
  if (!isObject(value) || !Array.isArray(value.slides) || !Array.isArray(value.questions)) {
    return invalid('Ungültiges Webinar');
  }
  if (value.slides.length > MAX_SLIDES) invalid(`Ein Webinar kann höchstens ${MAX_SLIDES} Folien haben`);
  if (value.questions.length > MAX_QUESTIONS) invalid(`Ein Webinar kann höchstens ${MAX_QUESTIONS} Fragen haben`);
  const slides = value.slides.map(parseSlide);
  const questions = value.questions.map(parseQuestion);
  if (hasDuplicates(slides) || hasDuplicates(questions)) invalid('Folien oder Fragen sind doppelt vorhanden');
  return {
    title: text(value.title, 300).trim(),
    description: text(value.description, 2000),
    slides,
    questions,
    passPercent: number(value.passPercent, 0, 100, 70),
    minSeconds: number(value.minSeconds, 0, 600, 10)
  };
}

/** List everything that has to be fixed before the webinar can be published */
export function findPublishProblems(document: WebinarDocument): string[] {
  const problems: string[] = [];
  if (!document.title) problems.push('Der Titel fehlt.');
  if (document.slides.length === 0) problems.push('Das Webinar hat noch keine Folien.');
  document.questions.forEach((question, index) => {
    const filled = question.answers.filter(answer => answer.trim());
    if (!question.question.trim()) problems.push(`Frage ${index + 1}: Der Fragetext fehlt.`);
    if (filled.length < 2) problems.push(`Frage ${index + 1}: Mindestens zwei Antworten sind nötig.`);
    else if (filled.length < question.answers.length) problems.push(`Frage ${index + 1}: Eine Antwort ist leer.`);
  });
  return problems;
}
