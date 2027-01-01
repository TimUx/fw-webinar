import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '../common/api.ts';
import { count } from '../common/text.ts';
import { useLoad } from '../common/useLoad.ts';
import { loadProgress } from './progress.ts';
import { SiteHeader } from './SiteHeader.tsx';

interface ListEntry {
  id: string; title: string; description: string; cover: string | null; slideCount: number; questionCount: number;
}

export const describeLength = ({ slideCount, questionCount }: { slideCount: number; questionCount: number }) =>
  [count(slideCount, 'Folie', 'Folien'), questionCount > 0 && count(questionCount, 'Frage', 'Fragen')].filter(Boolean).join(' · ');

export function WebinarList({ siteTitle, logo }: { siteTitle: string; logo: string | null }) {
  const { data: webinars, error, reload } = useLoad(() => api<ListEntry[]>('/webinars'), '');
  useEffect(() => { if (siteTitle) document.title = siteTitle; }, [siteTitle]);
  return (
    <>
      <SiteHeader title={siteTitle} logo={logo} />
      <main className="list">
        <h1>Webinare</h1>
        {error && (
          <div className="notice error" role="alert">
            <p>{error}</p>
            <button className="button" onClick={reload}>Noch einmal versuchen</button>
          </div>
        )}
        {!webinars && !error && <div className="center"><div className="spinner" role="status" aria-label="Wird geladen" /></div>}
        {webinars?.length === 0 && <p className="hint">Zurzeit sind keine Webinare verfügbar.</p>}
        <ul>
          {webinars?.map(webinar => (
            <li key={webinar.id}>
              <a href={`/w/${encodeURIComponent(webinar.id)}`}>
                <div className="cover">{webinar.cover ? <img src={webinar.cover} alt="" loading="lazy" /> : <span>{webinar.title}</span>}</div>
                <div className="info">
                  <h2>{webinar.title}</h2>
                  {webinar.description && <p>{webinar.description}</p>}
                  <p className="hint">{describeLength(webinar)}</p>
                  <span className="go">{loadProgress(webinar.id) ? 'Fortsetzen' : 'Ansehen'} <ArrowRight aria-hidden /></span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
