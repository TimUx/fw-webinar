import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, FileUp, Plus, Trash2, TriangleAlert } from 'lucide-react';
import type { AdminWebinar, Slide } from '../../../shared/types.ts';
import { api, uploadFile } from '../common/api.ts';
import { count } from '../common/text.ts';
import { NarrationPanel } from './NarrationPanel.tsx';
import { RichTextEditor } from './RichTextEditor.tsx';
import { Dialog, FileButton, useAction, useConfirm, useDrop } from './ui.tsx';
import type { DraftEditor } from './useDraft.ts';
import { PRESENTATION_TYPES } from './WebinarsPage.tsx';

const createSlide = (): Slide => ({
  id: crypto.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2)}`, // Without HTTPS
  title: 'Neue Folie', image: null, content: { type: 'doc', content: [{ type: 'paragraph' }] },
  note: '', noteSource: 'manual', recording: null, sourceKey: null, sourceText: null
});

interface Props { editor: DraftEditor; webinar: AdminWebinar; selected: string; onSelect: (id: string) => void }

export function SlidesTab({ editor, webinar, selected, onSelect }: Props) {
  const { change, importing, flush, show } = editor;
  const { slides } = webinar.draft;
  const index = Math.max(0, slides.findIndex(slide => slide.id === selected));
  const slide = slides[index] as Slide | undefined;
  const { busy, run } = useAction();
  const [ask, confirmDialog] = useConfirm();
  const [dragged, setDragged] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [replaceNotes, setReplaceNotes] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const audioStatus = useAudioStatus(webinar);
  const toCheck = slides.filter(({ noteSource, recording }) => noteSource === 'slide' && !recording).length;

  useEffect(() => { if (slide && slide.id !== selected) onSelect(slide.id); }, [slide?.id]);

  const changeSlides = (update: (slides: Slide[]) => Slide[]) => change(draft => ({ ...draft, slides: update(draft.slides) }));
  const changeSlide = (id: string, values: Partial<Slide>) =>
    changeSlides(list => list.map(item => (item.id === id ? { ...item, ...values } : item)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= slides.length || from === to) return;
    changeSlides(list => {
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  };
  const insert = (next: Slide) => {
    changeSlides(list => list.toSpliced(list.length === 0 ? 0 : index + 1, 0, next));
    onSelect(next.id);
  };
  const remove = async (item: Slide) => {
    if (!await ask({ title: 'Folie löschen?', text: `„${item.title || 'Ohne Titel'}“ wird aus dem Webinar entfernt.`, action: 'Löschen' })) return;
    onSelect((slides[index + 1] ?? slides[index - 1])?.id ?? '');
    changeSlides(list => list.filter(({ id }) => id !== item.id));
  };
  const importFile = (next: File) => run(async () => {
    setProgress(0);
    try {
      await flush();
      show(await uploadFile<AdminWebinar>(`/admin/webinars/${webinar.id}/import`, next, {
        fields: { replaceNotes: String(replaceNotes) }, onProgress: setProgress
      }));
      setFile(null);
    } finally {
      setProgress(null);
    }
  });
  const choose = (next: File) => (slides.length === 0 ? importFile(next) : setFile(next));
  const drop = useDrop(choose);

  return (
    <div className={`slides-tab${drop.over ? ' over' : ''}`} {...drop.handlers}>
      <aside className="strip" aria-label="Folien">
        <div className="row">
          <button className="button small" onClick={() => insert(createSlide())} disabled={importing}><Plus aria-hidden /> Folie</button>
          <FileButton className="button small" accept={PRESENTATION_TYPES} onFile={choose} disabled={importing || busy}><FileUp aria-hidden /> {slides.length > 0 ? 'Neue Fassung' : 'Importieren'}</FileButton>
        </div>
        {audioStatus && audioStatus.total > 0 && <p className="hint">Ton bereit: {audioStatus.ready} von {audioStatus.total}</p>}
        {toCheck > 0 && <p className="hint to-check"><TriangleAlert aria-hidden /> {count(toCheck, 'Sprechtext', 'Sprechtexte')} prüfen</p>}
        <ol>
          {slides.map((item, i) => (
            <li
              key={item.id} className={target === i && dragged !== null && dragged !== i ? (dragged < i ? 'drop-after' : 'drop-before') : ''}
              draggable={!importing}
              onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.title); setDragged(i); }}
              onDragEnd={() => { setDragged(null); setTarget(null); }}
              onDragOver={event => { if (dragged !== null) { event.preventDefault(); setTarget(i); } }}
              onDrop={event => { if (dragged !== null) { event.preventDefault(); move(dragged, i); setDragged(null); setTarget(null); } }}
            >
              <button
                aria-current={i === index || undefined} onClick={() => onSelect(item.id)}
                onKeyDown={event => {
                  if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || importing) return;
                  event.preventDefault();
                  move(i, i + (event.key === 'ArrowUp' ? -1 : 1));
                }}
              >
                <span className="number">{i + 1}</span>
                <span className="thumb">{item.image ? <img src={item.image} alt="" loading="lazy" draggable={false} /> : <span>{item.title}</span>}</span>
                <span className="name">{item.title || 'Ohne Titel'}{item.noteSource === 'slide' && !item.recording && <TriangleAlert aria-label="Sprechtext prüfen" />}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      {!slide ? (
        <div className="center">
          <p>{importing ? 'Die Folien erscheinen hier, sobald der Import fertig ist.' : 'Noch keine Folien. Ziehe eine Präsentation hierher oder lege eine Folie an.'}</p>
        </div>
      ) : (
        <>
          <section className="slide-main" aria-label={`Folie ${index + 1}`}>
            <div className="slide-head">
              <input
                className="input" value={slide.title} disabled={importing} maxLength={300} aria-label="Titel der Folie" placeholder="Titel der Folie"
                onChange={event => changeSlide(slide.id, { title: event.target.value })}
              />
              <button className="button icon" onClick={() => move(index, index - 1)} disabled={importing || index === 0} aria-label="Nach vorn schieben" title="Nach vorn (Alt + ↑)"><ArrowUp aria-hidden /></button>
              <button className="button icon" onClick={() => move(index, index + 1)} disabled={importing || index === slides.length - 1} aria-label="Nach hinten schieben" title="Nach hinten (Alt + ↓)"><ArrowDown aria-hidden /></button>
              <button className="button icon" onClick={() => insert({ ...slide, id: createSlide().id, title: `${slide.title} (Kopie)`, sourceKey: null, sourceText: null })} disabled={importing} aria-label="Folie duplizieren" title="Duplizieren"><Copy aria-hidden /></button>
              <button className="button icon danger" onClick={() => remove(slide)} disabled={importing} aria-label="Folie löschen" title="Löschen"><Trash2 aria-hidden /></button>
            </div>
            {slide.image
              ? <img className="slide-image" src={slide.image} alt={slide.title} />
              : <RichTextEditor
                  key={`${slide.id}-${editor.generation}`} webinarId={webinar.id} content={slide.content} disabled={importing}
                  onChange={content => changeSlide(slide.id, { content })}
                />}
          </section>
          <NarrationPanel key={`n-${slide.id}`} webinarId={webinar.id} slide={slide} disabled={importing} onChange={values => changeSlide(slide.id, values)} />
        </>
      )}

      {file && (
        <Dialog title="Neue Fassung importieren" onClose={() => { if (progress === null) setFile(null); }}>
          <p><strong>{file.name}</strong></p>
          <p>Bilder und Reihenfolge kommen aus der neuen Datei. Selbst bearbeitete Sprechtexte, Aufnahmen, Fragen und eigene Folien bleiben erhalten.</p>
          <label className="check"><input type="checkbox" checked={replaceNotes} onChange={event => setReplaceNotes(event.target.checked)} /> Auch bearbeitete Sprechtexte durch die Notizen der Datei ersetzen</label>
          {progress !== null && <progress max={100} value={progress} aria-label="Hochladen" />}
          <div className="row">
            <button className="button primary" onClick={() => importFile(file)} disabled={busy}>Importieren</button>
            <button className="button" onClick={() => setFile(null)} disabled={busy}>Abbrechen</button>
          </div>
        </Dialog>
      )}
      {confirmDialog}
    </div>
  );
}

/** Ask how much of the narration is prepared until everything is ready */
function useAudioStatus({ id, version }: AdminWebinar) {
  const [status, setStatus] = useState<{ total: number; ready: number } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let current = true;
    const check = async () => {
      const next = await api<{ total: number; ready: number }>(`/admin/webinars/${id}/narration`).catch(() => null);
      if (!current) return;
      setStatus(next);
      if (!next || next.ready < next.total) timer = setTimeout(check, 5000);
    };
    check();
    return () => { current = false; clearTimeout(timer); };
  }, [id, version]);
  return status;
}
