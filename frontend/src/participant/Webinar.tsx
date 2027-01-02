import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import type { PublicWebinar, SubmitResponse } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { Confirmation, type Participant } from './Confirmation.tsx';
import { createSilence } from './narration.ts';
import { Player } from './Player.tsx';
import { loadProgress, saveProgress, type Progress } from './progress.ts';
import { Quiz } from './Quiz.tsx';
import { Result } from './Result.tsx';
import { SiteHeader } from './SiteHeader.tsx';
import { describeLength } from './WebinarList.tsx';

type Stage = 'intro' | 'slides' | 'confirmation' | 'quiz' | 'result';

export function Webinar({ id, siteTitle, logo }: { id: string; siteTitle: string; logo: string | null }) {
  const params = new URLSearchParams(location.search);
  const preview = params.has('vorschau');
  const invitation = params.get('einladung');
  const query = invitation ? `?einladung=${encodeURIComponent(invitation)}` : '';
  // On shared devices everybody with an invitation has their own progress
  const progressId = invitation ? `${id}-${invitation}` : id;
  const base = `${preview ? '/admin' : ''}/webinars/${encodeURIComponent(id)}`;

  const { data: webinar, error, reload } = useLoad(
    () => api<PublicWebinar>(preview ? `${base}/preview` : `${base}${query}`), id);
  const [stage, setStage] = useState<Stage>('intro');
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [progress, setProgress] = useState<Progress | null>(() => (preview ? null : loadProgress(progressId)));
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => { if (webinar) document.title = webinar.title; }, [webinar]);
  useEffect(() => { window.scrollTo(0, 0); }, [stage]);

  if (!webinar) {
    return (
      <>
        <SiteHeader title={siteTitle} logo={logo} />
        <main className="center">
          {error
            ? <><p role="alert">{error}</p><button className="button" onClick={reload}>Noch einmal versuchen</button></>
            : <div className="spinner" role="status" aria-label="Wird geladen" />}
        </main>
      </>
    );
  }

  const updateProgress = (next: Progress | null) => {
    setProgress(next);
    if (!preview) saveProgress(progressId, next);
  };
  const start = (from: Progress | null) => {
    // Browsers only allow sound that was started by a tap. Later slides reuse this element.
    audio.current!.src = createSilence();
    audio.current!.play().catch(() => {});
    updateProgress(from ?? { slideId: webinar.slides[0].id, visited: [] });
    setStage('slides');
  };
  /** Go back from the quiz. After a failed attempt all slides can be opened freely. */
  const readAgain = () => {
    if (!progress) {
      updateProgress({ slideId: webinar.slides[0].id, visited: webinar.slides.map(slide => slide.id) });
    }
    setStage('slides');
  };
  const submit = async (person: Participant) => {
    if (preview) return;
    setResult(await api<SubmitResponse>(`${base}/results${query}`, {
      body: { ...person, answers, confirmed: true, quizVersion: webinar.quizVersion }
    }));
    updateProgress(null);
    setAnswers({});
    setStage('result');
  };
  const position = progress ? webinar.slides.findIndex(slide => slide.id === progress.slideId) : -1;
  const canContinue = position > 0 || (progress?.visited.length ?? 0) > 0;
  const startSlide = params.get('folie');
  const begin = startSlide && webinar.slides.some(slide => slide.id === startSlide) ? { slideId: startSlide, visited: [] } : null;
  const cover = webinar.slides.find(slide => slide.image)?.image;

  return (
    <>
      <audio ref={audio} hidden />
      {preview && <p className="preview-bar">Vorschau des Entwurfs. Ergebnisse werden nicht gespeichert.</p>}
      {stage !== 'slides' && <SiteHeader title={siteTitle} logo={logo} />}
      {stage === 'intro' && (
        <main className="intro">
          <div className="intro-text">
            <h1>{webinar.title}</h1>
            {webinar.participant && <p>Hallo {webinar.participant.name}, schön, dass du dabei bist.</p>}
            {webinar.description && <p>{webinar.description}</p>}
            <p className="hint">{describeLength({ slideCount: webinar.slides.length, questionCount: webinar.questions.length })}</p>
            <div className="actions">
              {canContinue ? (
                <>
                  <button className="button primary" onClick={() => start(progress)}>
                    <Play aria-hidden /> Bei Folie {Math.max(position, 0) + 1} fortsetzen
                  </button>
                  <button className="button" onClick={() => start(null)}><RotateCcw aria-hidden /> Von vorn beginnen</button>
                </>
              ) : (
                <button className="button primary" onClick={() => start(begin)}><Play aria-hidden /> Webinar starten</button>
              )}
            </div>
            <p className="hint">Die Folien werden vorgelesen. Schalte den Ton ein oder lies mit Untertiteln mit.</p>
          </div>
          {cover && <img className="intro-cover" src={cover} alt="" />}
        </main>
      )}
      {stage === 'slides' && progress && (
        <Player
          webinar={webinar} base={base} query={query} audio={audio} preview={preview}
          progress={progress} onProgress={updateProgress}
          onExit={() => setStage('intro')} onFinish={() => setStage('confirmation')}
        />
      )}
      {stage === 'confirmation' && (
        <Confirmation
          invited={webinar.participant} initial={participant} hasQuiz={webinar.questions.length > 0}
          onBack={readAgain}
          onConfirm={async person => {
            setParticipant(person);
            if (webinar.questions.length > 0) setStage('quiz');
            else await submit(person);
          }}
        />
      )}
      {stage === 'quiz' && participant && (
        <Quiz
          webinar={webinar} preview={preview} answers={answers} onAnswers={setAnswers} onBack={readAgain}
          onSubmit={() => submit(participant)}
        />
      )}
      {stage === 'result' && result && (
        <Result
          webinar={webinar} result={result}
          onRetry={() => { setResult(null); setStage('quiz'); }}
          onRestart={() => { setResult(null); start(null); }}
        />
      )}
    </>
  );
}
