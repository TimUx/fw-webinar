import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../common/base.css';
import '../common/slide.css';
import './participant.css';
import type { PublicSettings } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { WebinarList } from './WebinarList.tsx';
import { Webinar } from './Webinar.tsx';

function App() {
  const { data: settings } = useLoad(() => api<PublicSettings>('/settings'), '');
  const id = /^\/w\/([^/]+)/.exec(location.pathname)?.[1];
  const title = settings?.headerTitle ?? '';
  return id
    ? <Webinar id={decodeURIComponent(id)} siteTitle={title} logo={settings?.logoPath ?? null} />
    : <WebinarList siteTitle={title} logo={settings?.logoPath ?? null} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
