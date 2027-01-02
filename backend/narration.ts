import path from 'node:path';
import type { Cue, Slide } from '../shared/types.ts';
import { config } from './config.ts';
import { readSetting } from './db.ts';
import { HttpError } from './errors.ts';
import { listPublished } from './webinars.ts';

const LIVE_TIMEOUT = 120_000; // Milliseconds a listener waits at most
const REQUEST_TIMEOUT = 15_000;
// The queue of the speech service is lost if it restarts, so everything is announced again
const SYNC_INTERVAL = 10 * 60_000;
const RETRY_INTERVAL = 15_000;

const getDictionary = () => readSetting<Record<string, string>>('dictionary', {});
type Spoken = Pick<Slide, 'note' | 'recording'>;
const getTexts = (slides: Spoken[]) =>
  slides.filter(slide => !slide.recording && slide.note.trim()).map(slide => slide.note);

async function callTts(pathname: string, body?: unknown, timeout = REQUEST_TIMEOUT): Promise<Response> {
  const response = await fetch(new URL(pathname, config.ttsUrl), {
    signal: AbortSignal.timeout(timeout),
    ...(body !== undefined && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
  });
  if (!response.ok) {
    throw new Error(`TTS-Dienst antwortet mit ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
  return response;
}

const unavailable = (error: unknown): never => {
  console.error('Speech service:', (error as Error).message);
  throw new HttpError(503, 'Die Sprachausgabe ist zurzeit nicht verfügbar.');
};

/**
 * Get the audio of a text. If the good quality is not prepared yet, the
 * service quickly creates a simpler version and prepares the better one.
 * @returns MP3 data and the id that is needed to get the matching subtitles
 */
export async function synthesize(text: string): Promise<{ audio: Buffer; id: string }> {
  try {
    const response = await callTts('/synthesize', { text, live: true, dictionary: getDictionary() }, LIVE_TIMEOUT);
    return { audio: Buffer.from(await response.arrayBuffer()), id: response.headers.get('x-audio-id') || '' };
  } catch (error) {
    return unavailable(error);
  }
}

export async function getCues(text: string, audioId: string): Promise<Cue[]> {
  const response = await callTts('/cues', { text, audioId, dictionary: getDictionary() }).catch(unavailable);
  return (await response.json() as { cues: Cue[] }).cues;
}

/** Number of texts and how many of them are already prepared */
export async function getNarrationStatus(slides: Spoken[]): Promise<{ total: number; ready: number }> {
  const texts = getTexts(slides);
  const response = await callTts('/status', { texts, dictionary: getDictionary() }).catch(unavailable);
  return response.json() as Promise<{ total: number; ready: number }>;
}

export async function getBuiltInDictionary(): Promise<Record<string, string>> {
  return callTts('/dictionary').then(response => response.json() as Promise<Record<string, string>>).catch(() => ({}));
}

export const isSpeechAvailable = () => callTts('/health')
  .then(async response => (await response.json() as { status: string }).status === 'ok').catch(() => false);

/** Prepare audio in the background. Failures are only logged, the audio is then created on first playback. */
export async function pregenerate(slides: Spoken[]): Promise<boolean> {
  const texts = getTexts(slides);
  if (texts.length === 0) return true;
  try {
    await callTts('/pregenerate', { texts, dictionary: getDictionary() });
    return true;
  } catch (error) {
    console.error('Narration could not be prepared:', (error as Error).message);
    return false;
  }
}

/** Keep the audio of all published webinars prepared, existing audio is not created again */
export async function syncNarration(): Promise<void> {
  const done = await pregenerate(listPublished().flatMap(({ document }) => document.slides));
  setTimeout(syncNarration, done ? SYNC_INTERVAL : RETRY_INTERVAL).unref();
}

/** Path of an own recording on disk */
export const recordingPath = (url: string) =>
  path.join(config.uploadsDir, decodeURIComponent(url.slice('/uploads/'.length)));
