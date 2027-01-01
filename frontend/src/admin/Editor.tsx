import { useEffect, useState } from 'react';
import { ArrowLeft, Check, CloudAlert, Eye, LoaderCircle, Send } from 'lucide-react';
import type { AdminWebinar } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { InvitationsTab } from './InvitationsTab.tsx';
import { OptionsTab } from './OptionsTab.tsx';
import { QuizTab } from './QuizTab.tsx';
import { SlidesTab } from './SlidesTab.tsx';
import { Loading, useAction, useToast } from './ui.tsx';
import { useDraft, type SaveState } from './useDraft.ts';
import { WebinarStatus } from './WebinarsPage.tsx';

const TABS = [['folien', 'Folien'], ['fragen', 'Lernkontrolle'], ['einladungen', 'Einladungen'], ['optionen', 'Optionen']] as const;

function SaveInfo({ state }: { state: SaveState }) {
  if (state === 'saving') return <span className="save-info"><LoaderCircle aria-hidden /> Wird gespeichert</span>;
  if (state === 'saved') return <span className="save-info"><Check aria-hidden /> Gespeichert</span>;
  return <span className="save-info failed"><CloudAlert aria-hidden /> Nicht gespeichert</span>;
}

export function Editor({ id, tab }: { id: string; tab: string }) {
  const editor = useDraft(id);
  const { webinar, error, saveState, importing, flush, load, show, change, getVersion } = editor;
  const { busy, run } = useAction();
  const toast = useToast();
  const [slideId, setSlideId] = useState('');
  const title = webinar?.draft.title;
  useEffect(() => { if (title !== undefined) document.title = `${title || 'Ohne Titel'} – Verwaltung`; }, [title]);
  if (!webinar) return <Loading error={error} onRetry={load} />;

  const publish = () => run(async () => {
    await flush();
    show(await api<AdminWebinar>(`/admin/webinars/${id}/publish`, { body: { version: getVersion() } }));
    toast('Veröffentlicht. Der Ton wird im Hintergrund vorbereitet.');
  });
  const preview = () => {
    // Opened at once, otherwise the browser blocks the window
    const view = window.open('about:blank', '_blank');
    run(async () => {
      try {
        await flush();
        const url = `/w/${encodeURIComponent(id)}?vorschau=1${slideId ? `&folie=${encodeURIComponent(slideId)}` : ''}`;
        if (view) view.location.href = url;
      } catch (problem) {
        view?.close();
        throw problem;
      }
    });
  };
  const job = webinar.importJob;

  return (
    <main className="editor">
      <div className="editor-head">
        <a className="button quiet icon" href="#/" aria-label="Zurück zu allen Webinaren"><ArrowLeft aria-hidden /></a>
        <input
          className="title-input" value={webinar.draft.title} disabled={importing} maxLength={300} placeholder="Titel des Webinars" aria-label="Titel"
          onChange={event => change(draft => ({ ...draft, title: event.target.value }))}
        />
        <WebinarStatus {...webinar} />
        <SaveInfo state={saveState} />
        <button className="button" onClick={preview} disabled={busy || importing || webinar.draft.slides.length === 0}><Eye aria-hidden /> Vorschau</button>
        <button className="button primary" onClick={publish} disabled={busy || importing || !(webinar.hasChanges || saveState !== 'saved')}><Send aria-hidden /> Veröffentlichen</button>
      </div>
      {saveState === 'conflict' && (
        <div className="notice error banner" role="alert">
          <p>Das Webinar wurde in einem anderen Fenster geändert. Beim Neuladen gehen deine letzten Eingaben in diesem Fenster verloren.</p>
          <button className="button small" onClick={load}>Neu laden</button>
        </div>
      )}
      {importing && (
        <div className="notice banner" role="status"><p><strong>Präsentation wird importiert.</strong> {job!.message}</p><progress max={100} value={job!.progress} aria-label="Import" /></div>
      )}
      {job?.status === 'failed' && webinar.draft.slides.length === 0 && (
        <p className="notice error banner" role="alert"><strong>Der Import ist fehlgeschlagen.</strong> {job.message}</p>
      )}
      <nav className="tabs" aria-label="Bereiche des Webinars">
        {TABS.map(([name, label]) => (
          <a key={name} href={`#/w/${id}/${name}`} aria-current={tab === name ? 'page' : undefined}>
            {label}{name === 'folien' ? ` (${webinar.draft.slides.length})` : name === 'fragen' ? ` (${webinar.draft.questions.length})` : ''}
          </a>
        ))}
      </nav>
      {tab === 'fragen' ? <QuizTab editor={editor} webinar={webinar} />
        : tab === 'einladungen' ? <InvitationsTab webinar={webinar} show={show} />
        : tab === 'optionen' ? <OptionsTab editor={editor} webinar={webinar} />
        : <SlidesTab editor={editor} webinar={webinar} selected={slideId} onSelect={setSlideId} />}
    </main>
  );
}
