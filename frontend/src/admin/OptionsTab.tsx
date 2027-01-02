import type { AdminWebinar } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { copyText, formatDate, useAction, useToast } from './ui.tsx';
import type { DraftEditor } from './useDraft.ts';
import { webinarUrl } from './WebinarsPage.tsx';

export function OptionsTab({ editor: { change, importing, flush, show }, webinar }: { editor: DraftEditor; webinar: AdminWebinar }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const { draft } = webinar;
  const setFlags = (flags: { active?: boolean; inviteOnly?: boolean }) => run(async () => {
    await flush();
    show(await api<AdminWebinar>(`/admin/webinars/${webinar.id}`, { method: 'PATCH', body: flags }));
  });
  return (
    <div className="narrow">
      <label className="field">
        <span>Beschreibung</span>
        <textarea className="input" rows={3} maxLength={2000} value={draft.description} disabled={importing} onChange={event => change(current => ({ ...current, description: event.target.value }))} />
        <small>Steht auf der Startseite des Webinars.</small>
      </label>
      <label className="field inline">
        <span>Mindestzeit je neuer Folie</span>
        <span><input className="input number" type="number" min={0} max={600} value={draft.minSeconds} disabled={importing} onChange={event => change(current => ({ ...current, minSeconds: Number(event.target.value) }))} /> Sekunden</span>
      </label>
      <h2>Zugang</h2>
      <p className="hint">Diese beiden Schalter wirken sofort, auch ohne „Veröffentlichen“.</p>
      <label className="check"><input type="checkbox" checked={webinar.active} disabled={busy || importing} onChange={event => setFlags({ active: event.target.checked })} /><span>Webinar ist sichtbar, sobald es veröffentlicht ist</span></label>
      <label className="check"><input type="checkbox" checked={webinar.inviteOnly} disabled={busy || importing} onChange={event => setFlags({ inviteOnly: event.target.checked })} /><span>Nur mit persönlicher Einladung<br /><small className="hint">Das Webinar steht dann nicht in der öffentlichen Übersicht.</small></span></label>
      <label className="field">
        <span>Link zum Webinar</span>
        <span className="row nowrap">
          <input className="input" readOnly value={webinarUrl(webinar.id)} onFocus={event => event.target.select()} />
          <button type="button" className="button" onClick={() => run(async () => { await copyText(webinarUrl(webinar.id)); toast('Link kopiert'); })}>Kopieren</button>
        </span>
      </label>
      <p className="hint">
        {webinar.publishedAt ? `Zuletzt veröffentlicht: ${formatDate(webinar.publishedAt)}.` : 'Noch nicht veröffentlicht.'}
        {webinar.sourceFile && ` Importiert aus: ${webinar.sourceFile}.`}
      </p>
    </div>
  );
}
