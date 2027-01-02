import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { AdminWebinar, Question } from '../../../shared/types.ts';
import type { DraftEditor } from './useDraft.ts';

const MAX_ANSWERS = 8;

export function QuizTab({ editor: { change, importing }, webinar }: { editor: DraftEditor; webinar: AdminWebinar }) {
  const { questions, passPercent } = webinar.draft;
  const changeQuestions = (update: (questions: Question[]) => Question[]) =>
    change(draft => ({ ...draft, questions: update(draft.questions) }));
  const changeQuestion = (id: string, update: (question: Question) => Question) =>
    changeQuestions(list => list.map(question => (question.id === id ? update(question) : question)));
  const move = (from: number, to: number) => changeQuestions(list => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const removeAnswer = (question: Question, index: number): Question => ({
    ...question,
    answers: question.answers.filter((_, i) => i !== index),
    correctAnswer: question.correctAnswer > index ? question.correctAnswer - 1 : question.correctAnswer === index ? 0 : question.correctAnswer
  });
  const add = () => changeQuestions(list => [...list, {
    id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, question: '', answers: ['', '', ''], correctAnswer: 0
  }]);

  return (
    <fieldset className="narrow plain" disabled={importing}>
      {questions.length === 0
        ? <p>Ohne Fragen ist das Webinar bestanden, sobald die Teilnahme bestätigt ist.</p>
        : (
          <label className="field inline">
            <span>Zum Bestehen nötig</span>
            <span><input className="input number" type="number" min={0} max={100} value={passPercent} onChange={event => change(draft => ({ ...draft, passPercent: Number(event.target.value) }))} /> % richtige Antworten</span>
          </label>
        )}
      {questions.map((question, number) => (
        <section key={question.id} className="question" aria-label={`Frage ${number + 1}`}>
          <div className="row between">
            <h2>Frage {number + 1}</h2>
            <div className="row tight">
              <button type="button" className="button quiet icon small" disabled={number === 0} onClick={() => move(number, number - 1)} aria-label="Nach oben"><ArrowUp aria-hidden /></button>
              <button type="button" className="button quiet icon small" disabled={number === questions.length - 1} onClick={() => move(number, number + 1)} aria-label="Nach unten"><ArrowDown aria-hidden /></button>
              <button type="button" className="button quiet icon small danger" onClick={() => changeQuestions(list => list.filter(({ id }) => id !== question.id))} aria-label="Frage löschen"><Trash2 aria-hidden /></button>
            </div>
          </div>
          <textarea
            className="input" rows={2} value={question.question} aria-label="Fragetext" placeholder="Wie lautet die Frage?" autoFocus={!question.question}
            onChange={event => changeQuestion(question.id, current => ({ ...current, question: event.target.value }))}
          />
          <p className="hint">Markiere die richtige Antwort.</p>
          {question.answers.map((answer, index) => (
            <div key={index} className="answer-row">
              <input
                type="radio" name={question.id} checked={question.correctAnswer === index} aria-label={`Antwort ${index + 1} ist richtig`}
                onChange={() => changeQuestion(question.id, current => ({ ...current, correctAnswer: index }))}
              />
              <input
                className="input" value={answer} placeholder={`Antwort ${index + 1}`} aria-label={`Antwort ${index + 1}`}
                onChange={event => changeQuestion(question.id, current => ({ ...current, answers: current.answers.map((text, i) => (i === index ? event.target.value : text)) }))}
              />
              <button type="button" className="button quiet icon small" disabled={question.answers.length <= 2} onClick={() => changeQuestion(question.id, current => removeAnswer(current, index))} aria-label={`Antwort ${index + 1} entfernen`}><X aria-hidden /></button>
            </div>
          ))}
          {question.answers.length < MAX_ANSWERS && (
            <div><button type="button" className="button quiet small" onClick={() => changeQuestion(question.id, current => ({ ...current, answers: [...current.answers, ''] }))}><Plus aria-hidden /> Antwort</button></div>
          )}
        </section>
      ))}
      <div><button type="button" className="button" onClick={add}><Plus aria-hidden /> Frage hinzufügen</button></div>
    </fieldset>
  );
}
