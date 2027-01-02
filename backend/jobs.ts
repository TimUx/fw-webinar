import type { Job } from '../shared/types.ts';
import { get, run } from './db.ts';

interface JobRow extends Job { webinar_id: string | null; payload: string; attempts: number }

export type JobHandler = (
  payload: Record<string, unknown>, webinarId: string | null, onProgress: (progress: number, message: string) => void
) => Promise<string | void>;

const MAX_ATTEMPTS: Record<Job['type'], number> = { import: 2, mail: 4 };
const RETRY_DELAY = 60_000;

const handlers = new Map<Job['type'], JobHandler>();
let working = false;
let stopped = false;
let timer: NodeJS.Timeout | undefined;

/** Add a job. It is stored, so a restart does not lose it. */
export function addJob(type: Job['type'], payload: Record<string, unknown>, webinarId: string | null = null): number {
  const { lastInsertRowid } = run(
    'INSERT INTO jobs (type, webinar_id, payload, message, created_at) VALUES (?, ?, ?, ?, ?)',
    type, webinarId, JSON.stringify(payload), 'Wartet auf Start …', new Date().toISOString());
  setImmediate(work);
  return Number(lastInsertRowid);
}

export function getLatestImport(webinarId: string): Job | null {
  const row = get<Job>(`SELECT id, type, status, progress, message FROM jobs
    WHERE webinar_id = ? AND type = 'import' ORDER BY id DESC LIMIT 1`, webinarId);
  return row ? { ...row } : null;
}

export const isImporting = (webinarId: string) =>
  ['queued', 'running'].includes(getLatestImport(webinarId)?.status ?? '');

async function execute(job: JobRow): Promise<void> {
  const update = (progress: number, message: string) =>
    run('UPDATE jobs SET progress = ?, message = ? WHERE id = ?', Math.round(progress), message, job.id);
  run("UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = ?", job.id);
  try {
    const message = await handlers.get(job.type)!(JSON.parse(job.payload), job.webinar_id, update);
    run("UPDATE jobs SET status = 'done', progress = 100, message = ? WHERE id = ?", message || 'Fertig', job.id);
  } catch (error) {
    console.error(`Job ${job.id} (${job.type}) failed:`, error);
    // A broken presentation stays broken, a mail server may be available again later
    const retry = job.type === 'mail' && job.attempts + 1 < MAX_ATTEMPTS.mail;
    run('UPDATE jobs SET status = ?, message = ?, run_after = ? WHERE id = ?',
      retry ? 'queued' : 'failed', (error as Error).message.slice(0, 500),
      Date.now() + RETRY_DELAY * 5 ** job.attempts, job.id);
  }
}

/** One job after another: converting presentations needs a lot of memory */
async function work(): Promise<void> {
  if (working || stopped) return;
  working = true;
  clearTimeout(timer);
  try {
    let job: JobRow | undefined;
    while (!stopped && (job = get<JobRow>(
      "SELECT * FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY id LIMIT 1", Date.now()))) {
      await execute(job);
    }
  } finally {
    working = false;
    if (!stopped) timer = setTimeout(work, 30_000).unref();
  }
}

export function startJobs(jobHandlers: Record<Job['type'], JobHandler>): void {
  for (const [type, handler] of Object.entries(jobHandlers)) handlers.set(type as Job['type'], handler);
  // Interrupted by a restart. Give up if the job itself seems to cause the crash.
  for (const [type, attempts] of Object.entries(MAX_ATTEMPTS)) {
    run("UPDATE jobs SET status = 'failed', message = 'Mehrfach abgebrochen' WHERE status = 'running' AND type = ? AND attempts >= ?", type, attempts);
  }
  run("UPDATE jobs SET status = 'queued' WHERE status = 'running'");
  // Finished mails are only needed for error analysis
  run("DELETE FROM jobs WHERE type = 'mail' AND status = 'done' AND created_at < ?",
    new Date(Date.now() - 30 * 86_400_000).toISOString());
  work();
}

export function stopJobs(): void {
  stopped = true;
  clearTimeout(timer);
}
