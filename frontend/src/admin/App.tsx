import { useEffect, useState } from 'react';
import { ClipboardList, LogOut, Presentation, Settings } from 'lucide-react';
import type { PublicSettings } from '../../../shared/types.ts';
import { api, getToken, setToken } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { Editor } from './Editor.tsx';
import { Login } from './Login.tsx';
import { ResultsPage } from './ResultsPage.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { ToastProvider } from './ui.tsx';
import { WebinarsPage } from './WebinarsPage.tsx';

const readRoute = () => location.hash.replace(/^#\/?/, '').split('/');

export function App() {
  const [token, updateToken] = useState(getToken);
  const [route, setRoute] = useState(readRoute);
  const { data: settings, reload } = useLoad(() => api<PublicSettings>('/settings'), '');
  useEffect(() => {
    const onSession = () => updateToken(getToken());
    const onHash = () => setRoute(readRoute());
    window.addEventListener('session', onSession);
    window.addEventListener('storage', onSession); // Signed in or out in another tab
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('session', onSession);
      window.removeEventListener('storage', onSession);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const [page, id, tab] = route;
  const link = (target: string, label: string, Icon: typeof Settings) => (
    <a href={`#/${target}`} aria-current={page === target ? 'page' : undefined}><Icon aria-hidden /><span>{label}</span></a>
  );
  return (
    <ToastProvider>
      {!token ? <Login title={settings?.headerTitle ?? ''} /> : (
        <>
          <header className="top">
            <a className="brand" href="#/">{settings?.logoPath && <img src={settings.logoPath} alt="" />}<span>{settings?.headerTitle}</span></a>
            <nav aria-label="Hauptmenü">
              <a href="#/" aria-current={page === '' || page === 'w' ? 'page' : undefined}><Presentation aria-hidden /><span>Webinare</span></a>
              {link('ergebnisse', 'Ergebnisse', ClipboardList)}
              {link('einstellungen', 'Einstellungen', Settings)}
              <button onClick={() => setToken(null)}><LogOut aria-hidden /><span>Abmelden</span></button>
            </nav>
          </header>
          {page === 'w' && id ? <Editor key={id} id={id} tab={tab || 'folien'} />
            : page === 'ergebnisse' ? <ResultsPage initialWebinar={id ?? ''} />
            : page === 'einstellungen' ? <SettingsPage onChange={reload} />
            : <WebinarsPage />}
        </>
      )}
    </ToastProvider>
  );
}
