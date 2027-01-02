import { useState, type FormEvent } from 'react';
import { errorMessage } from '../common/api.ts';

export interface Participant { name: string; email: string }

interface Props {
  invited: Participant | null;
  initial: Participant | null;
  hasQuiz: boolean;
  onBack: () => void;
  onConfirm: (participant: Participant) => Promise<void>;
}

export function Confirmation({ invited, initial, hasQuiz, onBack, onConfirm }: Props) {
  const [name, setName] = useState((invited ?? initial)?.name ?? '');
  const [email, setEmail] = useState((invited ?? initial)?.email ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onConfirm({ name: name.trim(), email: email.trim() });
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  };

  return (
    <main className="sheet">
      <h1>Teilnahme bestätigen</h1>
      <form onSubmit={submit}>
        <label className="field">
          <span>Vor- und Nachname</span>
          <input className="input" required maxLength={200} autoComplete="name" value={name} disabled={invited !== null} onChange={event => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>E-Mail-Adresse</span>
          <input className="input" type="email" required maxLength={200} autoComplete="email" value={email} disabled={invited !== null} onChange={event => setEmail(event.target.value)} />
          <small>Dein Ergebnis wird mit Name und E-Mail-Adresse gespeichert und ist für die Verantwortlichen sichtbar.</small>
        </label>
        <div className="declaration">
          <p>Hiermit bestätige ich, dass ich das vorliegende Webinar vollständig durchgearbeitet und die dargestellten Inhalte sorgfältig gelesen habe. Ich versichere, dass ich die vermittelten Informationen zur Kenntnis genommen und verstanden habe.</p>
          <p>Ich bestätige weiterhin, dass mir der Inhalt klar und verständlich dargelegt wurde und ich keine weiteren Fragen oder Unklarheiten bezüglich der behandelten Themen habe.</p>
          {hasQuiz && <p>Mit dieser Bestätigung erkläre ich mich bereit, mein Wissen in der folgenden Lernkontrolle unter Beweis zu stellen.</p>}
          <label className="check">
            <input type="checkbox" required />
            <strong>Ja, ich habe das Webinar vollständig gelesen und verstanden. Mir sind keine Fragen oder Unklarheiten offen.</strong>
          </label>
        </div>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="actions">
          <button className="button primary" disabled={busy}>{hasQuiz ? 'Weiter zur Lernkontrolle' : 'Teilnahme abschließen'}</button>
          <button className="button" type="button" onClick={onBack}>Zurück zu den Folien</button>
        </div>
      </form>
    </main>
  );
}
