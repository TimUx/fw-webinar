import { Check, FileDown, X } from 'lucide-react';
import type { PublicWebinar, SubmitResponse } from '../../../shared/types.ts';

interface Props {
  webinar: PublicWebinar;
  result: SubmitResponse;
  onRetry: () => void;
  onRestart: () => void;
}

export function Result({ webinar, result, onRetry, onRestart }: Props) {
  return (
    <main className="sheet">
      <div className={`verdict ${result.passed ? 'passed' : 'failed'}`} role="status">
        <h1>{result.passed ? 'Bestanden' : 'Noch nicht bestanden'}</h1>
        {result.totalQuestions > 0
          ? <p>{result.score} von {result.totalQuestions} Fragen richtig ({result.percentage} %). Nötig sind {webinar.passPercent} %.</p>
          : <p>Deine Teilnahme ist gespeichert.</p>}
      </div>
      <div className="actions">
        {result.certificateUrl && (
          <a className="button primary" href={result.certificateUrl} target="_blank" rel="noreferrer"><FileDown aria-hidden /> Bescheinigung öffnen</a>
        )}
        {!result.passed && (
          <>
            <button className="button primary" onClick={onRestart}>Webinar wiederholen</button>
            <button className="button" onClick={onRetry}>Nur die Fragen wiederholen</button>
          </>
        )}
        <a className="button" href="/">Zur Übersicht</a>
      </div>
      {result.totalQuestions > 0 && (
        <ol className="review">
          {webinar.questions.map(({ id, question }) => (
            <li key={id} className={result.correct[id] ? 'right' : 'wrong'}>
              {result.correct[id] ? <Check aria-hidden /> : <X aria-hidden />}
              <span>{question}<strong>{result.correct[id] ? 'Richtig' : 'Falsch'}</strong></span>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
