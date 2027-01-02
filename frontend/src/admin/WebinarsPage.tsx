import { useEffect, useState } from 'react';
import { ClipboardList, Link2, Plus, Trash2, Upload } from 'lucide-react';
import type { AdminWebinar, WebinarSummary } from '../../../shared/types.ts';
import { api, uploadFile } from '../common/api.ts';
import { count } from '../common/text.ts';
import { useLoad } from '../common/useLoad.ts';
import { copyText, FileButton, formatDate, Loading, useAction, useConfirm, useDrop, useToast } from './ui.tsx';

export const PRESENTATION_TYPES = '.pptx,.pdf';
export const webinarUrl = (id: string) => `${location.origin}/w/${encodeURIComponent(id)}`;

export function WebinarStatus({ publishedAt, active, hasChanges }: Pick<WebinarSummary, 'publishedAt' | 'active' | 'hasChanges'>) {
  if (!publishedAt) return <span className="status">Entwurf</span>;
  if (!active) return <span className="status">Ausgeblendet</span>;
  return hasChanges ? <span className="status changed">Online, Änderungen offen</span> : <span className="status online">Online</span>;
}

export function WebinarsPage() {
  const { data: webinars, error, reload } = useLoad(() => api<WebinarSummary[]>('/admin/webinars'), '');
  const { busy, run } = useAction();
  const toast = useToast();
  const [ask, confirmDialog] = useConfirm();
  const [upload, setUpload] = useState<number | null>(null);
  useEffect(() => { document.title = 'Webinare – Verwaltung'; }, []);

  const importFile = (file: File) => run(async () => {
    if (!/\.(pptx|pdf)$/i.test(file.name)) throw new Error('Bitte eine PowerPoint-Datei (.pptx) oder ein PDF wählen.');
    setUpload(0);
    const title = file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ');
    const { id } = await api<AdminWebinar>('/admin/webinars', { body: { title } });
    try {
      await uploadFile(`/admin/webinars/${id}/import`, file, { onProgress: setUpload });
      location.hash = `#/w/${id}`;
    } catch (problem) {
      await api(`/admin/webinars/${id}`, { method: 'DELETE' });
      throw problem;
    } finally {
      setUpload(null);
    }
  });
  const create = () => run(async () => {
    const { id } = await api<AdminWebinar>('/admin/webinars', { body: {} });
    location.hash = `#/w/${id}`;
  });
  const remove = (webinar: WebinarSummary) => run(async () => {
    const results = webinar.resultCount > 0 ? ' Die Ergebnisse bleiben erhalten.' : '';
    if (!await ask({
      title: 'Webinar löschen?', action: 'Endgültig löschen',
      text: `„${webinar.title}“ wird mit allen Folien, Aufnahmen und Einladungen gelöscht.${results}`
    })) return;
    await api(`/admin/webinars/${webinar.id}`, { method: 'DELETE' });
    reload();
  });
  const drop = useDrop(importFile);

  return (
    <main className="page" {...drop.handlers}>
      <div className="page-title">
        <h1>Webinare</h1>
        <button className="button" onClick={create} disabled={busy}><Plus aria-hidden /> Leeres Webinar</button>
      </div>
      <div className={`dropzone${drop.over ? ' over' : ''}`}>
        {upload !== null ? (
          <><p><strong>Datei wird hochgeladen …</strong></p><progress max={100} value={upload} aria-label="Hochladen" /></>
        ) : (
          <>
            <Upload aria-hidden />
            <div>
              <p><strong>Präsentation hierher ziehen</strong></p>
              <p className="hint">PowerPoint oder PDF. Aus den Notizen wird der Sprechtext.</p>
            </div>
            <FileButton accept={PRESENTATION_TYPES} onFile={importFile} className="button primary" disabled={busy}>Datei auswählen</FileButton>
          </>
        )}
      </div>
      {!webinars ? <Loading error={error} onRetry={reload} /> : (
        <ul className="webinars">
          {webinars.map(webinar => (
            <li key={webinar.id}>
              <a className="open" href={`#/w/${webinar.id}`}>
                <span className="thumb">{webinar.cover && <img src={webinar.cover} alt="" loading="lazy" />}</span>
                <span className="text">
                  <strong>{webinar.title || 'Ohne Titel'}</strong>
                  <span className="hint">{count(webinar.slideCount, 'Folie', 'Folien')}, {count(webinar.questionCount, 'Frage', 'Fragen')}, geändert {formatDate(webinar.updatedAt)}</span>
                  <span><WebinarStatus {...webinar} />{webinar.inviteOnly && <span className="status">Nur mit Einladung</span>}</span>
                </span>
              </a>
              <div className="row">
                <a className="button quiet small" href={`#/ergebnisse/${webinar.id}`}><ClipboardList aria-hidden /> {count(webinar.resultCount, 'Ergebnis', 'Ergebnisse')}</a>
                {webinar.publishedAt && webinar.active && !webinar.inviteOnly && (
                  <button className="button quiet small" onClick={() => run(async () => { await copyText(webinarUrl(webinar.id)); toast('Link kopiert'); })}><Link2 aria-hidden /> Link kopieren</button>
                )}
                <button className="button quiet icon small danger" onClick={() => remove(webinar)} disabled={busy} aria-label={`${webinar.title} löschen`} title="Löschen"><Trash2 aria-hidden /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {confirmDialog}
    </main>
  );
}
