import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdminWebinar, WebinarDocument } from '../../../shared/types.ts';
import { api, ApiError, errorMessage } from '../common/api.ts';

const SAVE_DELAY = 800;
const RETRY_DELAY = 5000;
const IMPORT_POLL = 1000;

export type SaveState = 'saved' | 'saving' | 'failed' | 'conflict';
export const isImporting = (webinar: AdminWebinar) => ['queued', 'running'].includes(webinar.importJob?.status ?? '');

/** Loads a webinar and saves changes of the draft automatically, one request after another */
export function useDraft(id: string) {
  const [webinar, setWebinar] = useState<AdminWebinar | null>(null);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  /** Changes when the draft comes from the server, the text editor then has to start again */
  const [generation, setGeneration] = useState(0);
  const path = `/admin/webinars/${id}`;
  // The saving runs independently of rendering
  const current = useRef<AdminWebinar | null>(null);
  const dirty = useRef(false);
  const blocked = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = useCallback((next: AdminWebinar) => {
    current.current = next;
    setWebinar(next);
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await api<AdminWebinar>(path);
      dirty.current = false;
      blocked.current = false;
      show(next);
      setGeneration(value => value + 1);
      setSaveState('saved');
      setError('');
    } catch (problem) {
      setError(errorMessage(problem));
    }
  }, [path]);

  /** Save everything that is not saved yet. Rejects if that is not possible. */
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    if (saving.current) await saving.current.catch(() => {});
    if (!dirty.current || !current.current) return;
    if (blocked.current) throw new Error('Das Webinar wurde an anderer Stelle geändert. Bitte neu laden.');
    dirty.current = false;
    setSaveState('saving');
    const { version, draft } = current.current;
    saving.current = api<{ version: number }>(path, { method: 'PUT', body: { version, draft } }).then(saved => {
      show({ ...current.current!, version: saved.version, hasChanges: true });
      setSaveState(dirty.current ? 'saving' : 'saved');
    }, problem => {
      dirty.current = true;
      blocked.current = problem instanceof ApiError && problem.status === 409;
      setSaveState(blocked.current ? 'conflict' : 'failed');
      if (!blocked.current) timer.current = setTimeout(() => flush().catch(() => {}), RETRY_DELAY);
      throw problem;
    }).finally(() => { saving.current = null; });
    await saving.current;
    if (dirty.current) await flush();
  }, [path]);

  const change = useCallback((update: (draft: WebinarDocument) => WebinarDocument) => {
    if (!current.current || isImporting(current.current)) return;
    show({ ...current.current, draft: update(current.current.draft) });
    dirty.current = true;
    if (blocked.current) return;
    setSaveState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush().catch(() => {}), SAVE_DELAY);
  }, []);

  useEffect(() => {
    load();
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current || saving.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      flush().catch(() => {});
    };
  }, [load]);

  const importing = webinar !== null && isImporting(webinar);
  useEffect(() => {
    if (!importing) return;
    const poll = setInterval(load, IMPORT_POLL);
    return () => clearInterval(poll);
  }, [importing]);

  /** Version after the last change, components may still have an older one */
  const getVersion = () => current.current?.version;
  return { webinar, error, saveState, importing, change, flush, load, show, getVersion, generation };
}

export type DraftEditor = ReturnType<typeof useDraft>;
