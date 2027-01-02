import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage, setToken } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { Loading } from './ui.tsx';

export function Login({ title }: { title: string }) {
  const { data, error: loadError, reload } = useLoad(() => api<{ setupRequired: boolean }>('/auth/status'), '');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.title = 'Anmelden – Verwaltung'; }, []);
  if (!data) return <Loading error={loadError} onRetry={reload} />;
  const setup = data.setupRequired;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (setup && password !== repeated) return setError('Die Passwörter stimmen nicht überein.');
    setBusy(true);
    setError('');
    try {
      const { token } = await api<{ token: string }>(setup ? '/auth/setup' : '/auth/login', {
        body: setup ? { password } : { username, password }
      });
      setToken(token);
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <p className="hint">{title}</p>
        <h1>{setup ? 'Passwort festlegen' : 'Verwaltung'}</h1>
        {setup
          ? <p>Lege das Passwort für den Benutzer <strong>admin</strong> fest. Es braucht mindestens 8 Zeichen.</p>
          : <label className="field"><span>Benutzername</span><input className="input" required autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} /></label>}
        <label className="field">
          <span>Passwort</span>
          <input className="input" type="password" required autoFocus minLength={setup ? 8 : undefined} autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        {setup && (
          <label className="field">
            <span>Passwort wiederholen</span>
            <input className="input" type="password" required autoComplete="new-password" value={repeated} onChange={event => setRepeated(event.target.value)} />
          </label>
        )}
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{setup ? 'Festlegen und anmelden' : 'Anmelden'}</button>
      </form>
    </main>
  );
}
