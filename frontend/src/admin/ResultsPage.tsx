import { useEffect, useState } from 'react';
import { Download, FileText, Trash2 } from 'lucide-react';
import type { Result } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { count } from '../common/text.ts';
import { useLoad } from '../common/useLoad.ts';
import { createCsv } from './csv.ts';
import { formatDate, Loading, useAction, useConfirm } from './ui.tsx';

const PAGE_SIZE = 100;

export function ResultsPage({ initialWebinar }: { initialWebinar: string }) {
  const { data: results, error, reload } = useLoad(() => api<Result[]>('/admin/results'), '');
  const { busy, run } = useAction();
  const [ask, confirmDialog] = useConfirm();
  const [webinar, setWebinar] = useState(initialWebinar);
  const [outcome, setOutcome] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => { document.title = 'Ergebnisse – Verwaltung'; }, []);
  useEffect(() => setWebinar(initialWebinar), [initialWebinar]);
  if (!results) return <Loading error={error} onRetry={reload} />;

  // The newest title of each webinar, also of deleted ones
  const webinars = new Map(results.toReversed().map(result => [result.webinarId, result.webinarTitle]));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = results.filter(result =>
    (!webinar || result.webinarId === webinar) &&
    (!outcome || result.passed === (outcome === 'passed')) &&
    words.every(word => `${result.name} ${result.email}`.toLowerCase().includes(word)));
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([createCsv(shown)], { type: 'text/csv;charset=utf-8' }));
    link.download = `Ergebnisse-${new Date().toLocaleDateString('sv-SE')}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };
  const remove = (result: Result) => run(async () => {
    if (!await ask({ title: 'Ergebnis löschen?', action: 'Endgültig löschen', text: `Das Ergebnis von ${result.name} für „${result.webinarTitle}“ und die Bescheinigung werden gelöscht.` })) return;
    await api(`/admin/results/${result.id}`, { method: 'DELETE' });
    reload();
  });

  return (
    <main className="page">
      <div className="page-title">
        <h1>Ergebnisse</h1>
        <button className="button" onClick={download} disabled={shown.length === 0}><Download aria-hidden /> Als Excel-Tabelle (CSV)</button>
      </div>
      <div className="filters">
        <label className="field"><span>Webinar</span>
          <select className="input" value={webinar} onChange={event => setWebinar(event.target.value)}>
            <option value="">Alle</option>
            {webinar && !webinars.has(webinar) && <option value={webinar}>Ausgewähltes Webinar</option>}
            {[...webinars].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
        <label className="field"><span>Ergebnis</span>
          <select className="input" value={outcome} onChange={event => setOutcome(event.target.value)}>
            <option value="">Alle</option><option value="passed">Bestanden</option><option value="failed">Nicht bestanden</option>
          </select>
        </label>
        <label className="field"><span>Name oder E-Mail</span><input className="input" type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      </div>
      <p className="hint" role="status">{count(shown.length, 'Ergebnis', 'Ergebnisse')}, {shown.filter(({ passed }) => passed).length} bestanden</p>
      {shown.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Webinar</th><th>Ergebnis</th><th>Abgeschlossen</th><th><span className="visually-hidden">Aktionen</span></th></tr></thead>
            <tbody>
              {shown.slice(0, limit).map(result => (
                <tr key={result.id}>
                  <td><strong>{result.name}</strong><br /><span className="hint">{result.email}</span></td>
                  <td>{result.webinarTitle}</td>
                  <td><span className={`status ${result.passed ? 'online' : 'failed'}`}>{result.passed ? 'Bestanden' : 'Nicht bestanden'}</span>{result.totalQuestions > 0 && <span className="hint"> {result.score}/{result.totalQuestions}</span>}</td>
                  <td>{formatDate(result.completedAt)}</td>
                  <td className="row tight nowrap">
                    {result.certificateUrl && <a className="button quiet icon small" href={result.certificateUrl} target="_blank" rel="noreferrer" title="Bescheinigung" aria-label={`Bescheinigung von ${result.name}`}><FileText aria-hidden /></a>}
                    <button className="button quiet icon small danger" onClick={() => remove(result)} disabled={busy} title="Löschen" aria-label={`Ergebnis von ${result.name} löschen`}><Trash2 aria-hidden /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > limit && <div><button className="button" onClick={() => setLimit(limit + PAGE_SIZE)}>Weitere anzeigen</button></div>}
      {confirmDialog}
    </main>
  );
}
