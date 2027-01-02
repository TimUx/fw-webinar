import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type DragEvent, type ReactNode
} from 'react';
import { X } from 'lucide-react';
import { errorMessage } from '../common/api.ts';

// ---------- Messages ----------

interface Toast { id: number; text: string; error: boolean }
const ToastContext = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const show = useCallback((text: string, error = false) => {
    const id = nextId.current++;
    setToasts(list => [...list.slice(-2), { id, text, error }]);
    setTimeout(() => setToasts(list => list.filter(toast => toast.id !== id)), error ? 9000 : 4000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status">
        {toasts.map(toast => <p key={toast.id} className={toast.error ? 'error' : ''}>{toast.text}</p>)}
      </div>
    </ToastContext>
  );
}

/** Run an action and show its error. "busy" prevents starting it twice. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(errorMessage(error), true);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

// ---------- Dialogs ----------

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current!.open) dialog.current!.showModal(); }, []);
  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="button quiet icon small" onClick={() => dialog.current!.close()} aria-label="Schließen"><X aria-hidden /></button>
      </header>
      {children}
    </dialog>
  );
}

interface Question { title: string; text: string; action: string }

/** Ask before something cannot be undone. Returns a function and the dialog to render. */
export function useConfirm() {
  const [question, setQuestion] = useState<(Question & { answer: (yes: boolean) => void }) | null>(null);
  const ask = (next: Question) => new Promise<boolean>(answer => setQuestion({ ...next, answer }));
  const close = (yes: boolean) => {
    question?.answer(yes);
    setQuestion(null);
  };
  const element = question && (
    <Dialog title={question.title} onClose={() => close(false)}>
      <p>{question.text}</p>
      <div className="row">
        <button className="button primary" onClick={() => close(true)}>{question.action}</button>
        <button className="button" autoFocus onClick={() => close(false)}>Abbrechen</button>
      </div>
    </Dialog>
  );
  return [ask, element] as const;
}

// ---------- Files ----------

/** Choose files by button or by dropping them onto the area */
export function useDrop(onFile: (file: File) => void) {
  const [over, setOver] = useState(false);
  const isFile = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!isFile(event)) return;
        event.preventDefault();
        setOver(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (event: DragEvent) => {
        if (!isFile(event)) return;
        event.preventDefault();
        setOver(false);
        if (event.dataTransfer.files[0]) onFile(event.dataTransfer.files[0]);
      }
    }
  };
}

export function FileButton({ accept, onFile, children, className = 'button', disabled }: {
  accept: string; onFile: (file: File) => void; children: ReactNode; className?: string; disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current!.click()}>{children}</button>
      <input
        ref={input} type="file" accept={accept} hidden
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = ''; // The same file can be chosen again
          if (file) onFile(file);
        }}
      />
    </>
  );
}

export function Loading({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <div className="center">
      {error
        ? <><p role="alert">{error}</p>{onRetry && <button className="button" onClick={onRetry}>Noch einmal versuchen</button>}</>
        : <div className="spinner" role="status" aria-label="Wird geladen" />}
    </div>
  );
}

export const formatDate = (date: string) =>
  new Date(date).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // Without HTTPS the clipboard is not available
  window.prompt('Link kopieren:', text);
}
