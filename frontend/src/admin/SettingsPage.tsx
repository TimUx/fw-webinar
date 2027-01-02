import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Plus, Volume2, X } from 'lucide-react';
import type { AdminSettings, SmtpSettings } from '../../../shared/types.ts';
import { api, request, setToken, uploadFile } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { FileButton, Loading, useAction, useToast } from './ui.tsx';

interface Settings extends AdminSettings { builtInDictionary: Record<string, string>; speechAvailable: boolean }

/** Part of the page with its own save button */
function Section({ title, hint, onSave, children }: { title: string; hint?: string; onSave: () => Promise<unknown>; children: ReactNode }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(async () => { await onSave(); toast('Gespeichert'); });
  };
  return (
    <form className="settings-section" onSubmit={submit}>
      <div><h2>{title}</h2>{hint && <p className="hint">{hint}</p>}</div>
      <div className="stack">{children}<div><button className="button primary" disabled={busy}>Speichern</button></div></div>
    </form>
  );
}

const save = (body: unknown) => api<AdminSettings>('/admin/settings', { method: 'PATCH', body });

export function SettingsPage({ onChange }: { onChange: () => void }) {
  const { data, error, reload } = useLoad(() => api<Settings>('/admin/settings'), '');
  useEffect(() => { document.title = 'Einstellungen – Verwaltung'; }, []);
  if (!data) return <Loading error={error} onRetry={reload} />;
  return (
    <main className="page settings">
      <div className="page-title"><h1>Einstellungen</h1></div>
      <Appearance settings={data} onChange={onChange} />
      <Pronunciation settings={data} />
      <MailSettings settings={data} />
      <Retention settings={data} />
      <Password />
    </main>
  );
}

function Appearance({ settings, onChange }: { settings: Settings; onChange: () => void }) {
  const { run } = useAction();
  const [title, setTitle] = useState(settings.headerTitle);
  const [logo, setLogo] = useState(settings.logoPath);
  const update = (next: AdminSettings) => { setLogo(next.logoPath); onChange(); };
  return (
    <Section title="Erscheinungsbild" onSave={async () => update(await save({ headerTitle: title }))}>
      <label className="field"><span>Name der Plattform</span><input className="input" required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <div className="field">
        <span>Logo</span>
        {logo && <img className="logo-preview" src={logo} alt="Aktuelles Logo" />}
        <div className="row">
          <FileButton accept=".png,.jpg,.jpeg,.webp,.gif" onFile={file => run(async () => update(await uploadFile<AdminSettings>('/admin/settings/logo', file)))}>{logo ? 'Ersetzen' : 'Hochladen'}</FileButton>
          {logo && <button type="button" className="button danger" onClick={() => run(async () => update(await api<AdminSettings>('/admin/settings/logo', { method: 'DELETE' })))}>Entfernen</button>}
        </div>
        <small>Auf der Bescheinigung erscheinen PNG- und JPG-Logos.</small>
      </div>
    </Section>
  );
}

function Pronunciation({ settings }: { settings: Settings }) {
  const { busy, run } = useAction();
  const player = useRef<HTMLAudioElement>(null);
  const [entries, setEntries] = useState(() => Object.entries(settings.dictionary));
  const [text, setText] = useState('Das TLF und die PSA sind z. B. vor dem Einsatz zu prüfen.');
  const change = (index: number, position: 0 | 1, value: string) =>
    setEntries(list => list.map((entry, i) => (i === index ? (position === 0 ? [value, entry[1]] : [entry[0], value]) : entry)));
  const store = () => save({ dictionary: Object.fromEntries(entries) });
  const listen = () => run(async () => {
    await store();
    const blob = await (await request('/admin/speak', { body: { text } })).blob();
    player.current!.src = URL.createObjectURL(blob);
    await player.current!.play();
  });
  const builtIn = Object.entries(settings.builtInDictionary);
  return (
    <Section title="Aussprache" hint="Wörter, die die Stimme falsch liest. Groß- und Kleinschreibung zählt." onSave={store}>
      <audio ref={player} hidden />
      {!settings.speechAvailable && <p className="notice error">Der Sprachdienst ist zurzeit nicht erreichbar.</p>}
      {entries.map(([word, spoken], index) => (
        <div key={index} className="row nowrap">
          <input className="input" value={word} placeholder="Geschrieben, z. B. GW-L" aria-label="Geschrieben" onChange={event => change(index, 0, event.target.value)} />
          <input className="input" value={spoken} placeholder="Gesprochen, z. B. Gerätewagen Logistik" aria-label="Gesprochen" onChange={event => change(index, 1, event.target.value)} />
          <button type="button" className="button quiet icon" onClick={() => setEntries(list => list.filter((_, i) => i !== index))} aria-label="Eintrag entfernen"><X aria-hidden /></button>
        </div>
      ))}
      <div><button type="button" className="button small" onClick={() => setEntries(list => [...list, ['', '']])}><Plus aria-hidden /> Wort</button></div>
      <label className="field"><span>Ausprobieren</span>
        <span className="row nowrap"><input className="input" value={text} onChange={event => setText(event.target.value)} /><button type="button" className="button" onClick={listen} disabled={busy || !text.trim()}><Volume2 aria-hidden /> Anhören</button></span>
        <small>Speichert die Wörter und liest den Satz vor.</small>
      </label>
      {builtIn.length > 0 && (
        <details><summary>Bereits eingebaut ({builtIn.length})</summary><dl className="dictionary">{builtIn.map(([word, spoken]) => <div key={word}><dt>{word}</dt><dd>{spoken}</dd></div>)}</dl></details>
      )}
    </Section>
  );
}

function MailSettings({ settings }: { settings: Settings }) {
  const { busy, run } = useAction();
  const toast = useToast();
  const [smtp, setSmtp] = useState<SmtpSettings>(settings.smtp);
  const [password, setPassword] = useState('');
  const [testAddress, setTestAddress] = useState(settings.smtp.recipient || settings.smtp.from);
  const set = (values: Partial<SmtpSettings>) => setSmtp(current => ({ ...current, ...values }));
  const store = async () => {
    setSmtp((await save({ smtp: { ...smtp, password } })).smtp);
    setPassword('');
  };
  const text = (label: string, name: 'host' | 'username' | 'from' | 'recipient', hint?: string, type = 'text') => (
    <label className="field"><span>{label}</span><input className="input" type={type} autoComplete="off" value={smtp[name]} onChange={event => set({ [name]: event.target.value })} />{hint && <small>{hint}</small>}</label>
  );
  return (
    <Section title="E-Mail-Versand" hint="Für Bescheinigungen, Benachrichtigungen und Einladungen. Ohne Server werden keine E-Mails verschickt." onSave={store}>
      <div className="two">
        {text('SMTP-Server', 'host')}
        <label className="field"><span>Port</span><input className="input" type="number" min={1} max={65535} value={smtp.port} onChange={event => set({ port: Number(event.target.value) })} /></label>
        {text('Benutzername', 'username')}
        <label className="field"><span>Passwort</span><input className="input" type="password" autoComplete="new-password" value={password} placeholder={smtp.hasPassword ? 'Gespeichert, leer lassen' : ''} onChange={event => setPassword(event.target.value)} /></label>
        {text('Absender', 'from', undefined, 'email')}
        {text('Ergebnisse senden an', 'recipient', undefined, 'email')}
      </div>
      <label className="check"><input type="checkbox" checked={smtp.rejectUnauthorized} onChange={event => set({ rejectUnauthorized: event.target.checked })} /><span>Zertifikat des Servers prüfen (empfohlen)</span></label>
      <label className="field"><span>Test-E-Mail</span>
        <span className="row nowrap">
          <input className="input" type="email" value={testAddress} onChange={event => setTestAddress(event.target.value)} />
          <button type="button" className="button" disabled={busy || !testAddress || !smtp.host} onClick={() => run(async () => { await store(); await api('/admin/settings/test-mail', { body: { recipient: testAddress } }); toast('Test-E-Mail verschickt'); })}>Senden</button>
        </span>
        <small>Speichert die Angaben und schickt eine E-Mail.</small>
      </label>
    </Section>
  );
}

function Retention({ settings }: { settings: Settings }) {
  const [enabled, setEnabled] = useState(settings.retentionMonths > 0);
  const [months, setMonths] = useState(settings.retentionMonths || 36);
  return (
    <Section title="Löschfrist" hint="Ergebnisse enthalten Namen und E-Mail-Adressen." onSave={() => save({ retentionMonths: enabled ? months : 0 })}>
      <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /><span>Alte Ergebnisse automatisch löschen</span></label>
      {enabled && (
        <>
          <label className="field inline"><span>Löschen nach</span><span><input className="input number" type="number" required min={1} max={600} value={months} onChange={event => setMonths(Number(event.target.value))} /> Monaten</span></label>
          <p className="notice warn">Ältere Ergebnisse werden täglich und endgültig gelöscht, auch ihre Bescheinigungen.</p>
        </>
      )}
    </Section>
  );
}

function Password() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const store = async () => {
    const { token } = await api<{ token: string }>('/admin/password', { method: 'PUT', body: { currentPassword: current, newPassword: next } });
    setToken(token);
    setCurrent('');
    setNext('');
  };
  return (
    <Section title="Passwort ändern" hint="Alle anderen Anmeldungen werden dabei beendet." onSave={store}>
      <input type="text" autoComplete="username" value="admin" readOnly hidden />
      <label className="field"><span>Aktuelles Passwort</span><input className="input" type="password" required autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} /></label>
      <label className="field"><span>Neues Passwort</span><input className="input" type="password" required minLength={8} autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} /><small>Mindestens 8 Zeichen</small></label>
    </Section>
  );
}
