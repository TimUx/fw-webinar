import { useRef, useState, type FormEvent } from 'react';
import type { PublicWebinar } from '../../../shared/types.ts';
import { ApiError, errorMessage } from '../common/api.ts';

interface Props {
  webinar: PublicWebinar;
  preview: boolean;
  answers: Record<string, number>;
  onAnswers: (answers: Record<string, number>) => void;
  onBack: () => void;
  onSubmit: () => Promise<void>;
}

export function Quiz({ webinar, preview, answers, onAnswers, onBack, onSubmit }: Props) {
  const { questions } = webinar;
  const [showMissing, setShowMissing] = useState(false);
  const [error, setError] = useState<{ message: string; outdated: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const answered = questions.filter(({ id }) => id in answers).length;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const missing = questions.findIndex(({ id }) => !(id in answers));
    setShowMissing(missing !== -1);
    if (missing !== -1) {
      const input = form.current!.querySelectorAll('fieldset')[missing].querySelector('input')!;
      input.focus({ preventScroll: true });
      input.closest('fieldset')!.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      return; // The result is shown instead
    } catch (problem) {
      setError({ message: errorMessage(problem), outdated: problem instanceof ApiError && problem.status === 409 });
    }
    setBusy(false);
  };

  return (
    <main className="sheet">
      <h1>Lernkontrolle</h1>
      <p>Zum Bestehen brauchst du mindestens {webinar.passPercent} % richtige Antworten. Je Frage ist genau eine Antwort richtig.</p>
      <form ref={form} onSubmit={submit} noValidate>
        {questions.map((question, number) => {
          const missing = showMissing && !(question.id in answers);
          return (
            <fieldset key={question.id} className={missing ? 'missing' : ''}>
              <legend><span>Frage {number + 1}</span>{question.question}</legend>
              {missing && <p className="missing-text">Bitte wähle eine Antwort.</p>}
              {question.answers.map((answer, index) => (
                <label key={index} className="answer">
                  <input
                    type="radio" name={question.id} checked={answers[question.id] === index}
                    onChange={() => onAnswers({ ...answers, [question.id]: index })}
                  />
                  <span>{answer}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
        {error && (
          <div className="notice error" role="alert">
            <p>{error.message}</p>
            {error.outdated && <button type="button" className="button" onClick={() => location.reload()}>Neue Fragen laden</button>}
          </div>
        )}
        <div className="actions">
          <button className="button primary" disabled={busy || preview}>{busy ? 'Wird ausgewertet …' : 'Antworten abgeben'}</button>
          <button className="button" type="button" onClick={onBack}>Noch einmal nachlesen</button>
          <span className="hint" aria-live="polite">{preview ? 'In der Vorschau nicht möglich' : `${answered} von ${questions.length} beantwortet`}</span>
        </div>
      </form>
    </main>
  );
}
