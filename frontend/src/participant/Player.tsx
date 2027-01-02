import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Captions, CaptionsOff, ChevronLeft, ChevronRight, List, Maximize, Pause, Play, RefreshCw, X
} from 'lucide-react';
import type { PublicWebinar } from '../../../shared/types.ts';
import { useNarration } from './narration.ts';
import type { Progress } from './progress.ts';

const RATES = [0.8, 1, 1.2, 1.5];
const SWIPE_DISTANCE = 60;
const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const formatRate = (rate: number) => `${rate.toLocaleString('de-DE')}×`;

/** Setting that is kept for the next visit */
function useStored<T>(name: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try { return JSON.parse(localStorage.getItem(name) ?? '') as T; } catch { return initial; }
  });
  const store = (next: T) => {
    setValue(next);
    try { localStorage.setItem(name, JSON.stringify(next)); } catch { /* not important */ }
  };
  return [value, store] as const;
}

interface Props {
  webinar: PublicWebinar;
  base: string;
  query: string;
  audio: RefObject<HTMLAudioElement | null>;
  preview: boolean;
  progress: Progress;
  onProgress: (progress: Progress) => void;
  onExit: () => void;
  onFinish: () => void;
}

export function Player({ webinar, base, query, audio, preview, progress, onProgress, onExit, onFinish }: Props) {
  const { slides } = webinar;
  const index = Math.max(0, slides.findIndex(slide => slide.id === progress.slideId));
  const slide = slides[index];
  const isLast = index === slides.length - 1;
  const visited = new Set(progress.visited);
  const isVisited = preview || visited.has(slide.id);

  const [captions, setCaptions] = useStored('webinar-captions', true);
  const [rate, setRate] = useStored('webinar-rate', 1);
  const [autoNext, setAutoNext] = useStored('webinar-auto-next', true);
  const [shown, setShown] = useState({ id: slide.id, seconds: 0 });
  const remaining = isVisited ? 0 : Math.max(0, webinar.minSeconds - (shown.id === slide.id ? shown.seconds : 0));
  const [finished, setFinished] = useState(false);
  const overview = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLElement>(null);

  const narration = useNarration(audio, base, query, slide, slides[index + 1], rate, () => setFinished(true));

  // Timers call goTo of an earlier render, which must not reset the progress made since then
  const latest = useRef(progress);
  latest.current = progress;
  const goTo = (target: number) => {
    if (target >= 0 && target < slides.length) onProgress({ ...latest.current, slideId: slides[target].id });
  };
  const canLeave = remaining === 0;
  const next = () => {
    if (!canLeave) return;
    if (isLast) onFinish();
    else goTo(index + 1);
  };

  useEffect(() => setFinished(false), [slide.id]);

  // New slides have to be shown for a while. Only the time in which the page is visible counts.
  useEffect(() => {
    if (isVisited) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setShown(({ id, seconds }) => ({ id: slide.id, seconds: id === slide.id ? seconds + 1 : 1 }));
    }, 1000);
    return () => clearInterval(timer);
  }, [slide.id, isVisited]);
  useEffect(() => {
    if (canLeave && !visited.has(slide.id)) onProgress({ slideId: slide.id, visited: [...visited, slide.id] });
  }, [slide.id, canLeave]);

  useEffect(() => {
    if (finished && autoNext && canLeave && !isLast) {
      const timer = setTimeout(next, 900);
      return () => clearTimeout(timer);
    }
  }, [finished, autoNext, canLeave]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || overview.current?.open || target.closest('select, input')) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') next();
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') goTo(index - 1);
      else if (event.key === ' ' && !target.closest('button, a')) narration.toggle();
      else if (event.key.toLowerCase() === 'u') setCaptions(!captions);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const touch = useRef<{ x: number; y: number } | null>(null);
  const cue = narration.cues.findLast(({ start }) => start <= narration.time + 0.05);
  const caption = narration.cues.length > 0 ? cue?.text ?? narration.cues[0].text : slide.note;
  const firstNew = slides.findIndex(({ id }) => !visited.has(id));
  const canOpen = (target: number) => preview || visited.has(slides[target].id) || target === firstNew;

  return (
    <main className="player" ref={root}>
      <header>
        <button className="button quiet icon" onClick={onExit} aria-label="Webinar verlassen"><X aria-hidden /></button>
        <h1>{webinar.title}</h1>
        <button className="button quiet" onClick={() => overview.current!.showModal()} aria-label="Folienübersicht">
          <List aria-hidden /> {index + 1} / {slides.length}
        </button>
      </header>
      <div className="segments" aria-hidden>
        {slides.map(({ id }, i) => <span key={id} className={i === index ? 'current' : visited.has(id) ? 'done' : ''} />)}
      </div>

      <div
        className="stage"
        onTouchStart={event => {
          touch.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
        }}
        onTouchEnd={event => {
          if (!touch.current) return;
          const x = event.changedTouches[0].clientX - touch.current.x;
          const y = event.changedTouches[0].clientY - touch.current.y;
          if (Math.abs(x) < SWIPE_DISTANCE || Math.abs(x) < Math.abs(y) * 2) return;
          if (x < 0) next(); else goTo(index - 1);
        }}
      >
        {slide.image
          ? <img key={slide.id} src={slide.image} alt={slide.title} />
          // The server renders this from the editor's own format, scripts cannot be part of it
          : <div key={slide.id} className="slide-frame" tabIndex={0} role="region" aria-label={slide.title || `Folie ${index + 1}`}>
              <div className="slide-text" dangerouslySetInnerHTML={{ __html: slide.html ?? '' }} />
            </div>}
        {slides[index + 1]?.image && <link rel="prefetch" as="image" href={slides[index + 1].image!} />}
      </div>
      <p className="visually-hidden" aria-live="polite">Folie {index + 1} von {slides.length}: {slide.title}</p>

      {captions && (
        <div className={`captions${narration.cues.length > 0 ? '' : ' full'}`} tabIndex={narration.cues.length > 0 ? undefined : 0}>
          <p>{caption}</p>
        </div>
      )}

      <div className="controls">
        {narration.state === 'failed' ? (
          <p className="audio-problem" role="alert">
            Der Ton konnte nicht geladen werden.
            <button className="button small" onClick={narration.retry}><RefreshCw aria-hidden /> Noch einmal</button>
          </p>
        ) : (
          <div className="timeline">
            {narration.state === 'ready' && narration.duration > 0 ? (
              <>
                <span>{formatTime(narration.time)}</span>
                <input
                  type="range" min={0} max={narration.duration} step={0.1} value={narration.time} aria-label="Position im Ton"
                  aria-valuetext={`${formatTime(narration.time)} von ${formatTime(narration.duration)}`}
                  style={{ '--done': `${(narration.time / narration.duration) * 100}%` } as React.CSSProperties}
                  onChange={event => { setFinished(false); narration.seek(Number(event.target.value)); }}
                />
                <span>{formatTime(narration.duration)}</span>
              </>
            ) : <span>{narration.state === 'silent' ? 'Diese Folie hat keinen Ton.' : 'Ton wird geladen …'}</span>}
          </div>
        )}
        <div className="buttons">
          <div className="options">
            <button className="button quiet icon" aria-pressed={captions} onClick={() => setCaptions(!captions)} aria-label="Untertitel" title="Untertitel (U)">
              {captions ? <Captions aria-hidden /> : <CaptionsOff aria-hidden />}
            </button>
            <button
              className="button quiet rate" onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
              aria-label={`Geschwindigkeit ${formatRate(rate)}`} title="Geschwindigkeit"
            >{formatRate(rate)}</button>
            {document.fullscreenEnabled && (
              <button
                className="button quiet icon wide-only" aria-label="Vollbild" title="Vollbild"
                onClick={() => (document.fullscreenElement ? document.exitFullscreen() : root.current!.requestFullscreen())}
              ><Maximize aria-hidden /></button>
            )}
          </div>
          <div className="main-buttons">
            <button className="button icon" onClick={() => goTo(index - 1)} disabled={index === 0} aria-label="Vorherige Folie"><ChevronLeft aria-hidden /></button>
            <button
              className="button icon play" onClick={() => { setFinished(false); narration.toggle(); }}
              disabled={narration.state === 'silent' || narration.state === 'failed'}
              aria-label={narration.playing && !finished ? 'Pause' : 'Abspielen'}
            >{narration.playing && !finished ? <Pause aria-hidden /> : <Play aria-hidden />}</button>
            <button className="button primary next" onClick={next} aria-disabled={!canLeave}>
              {canLeave ? (isLast ? 'Abschließen' : 'Weiter') : `Weiter in ${remaining} s`} <ChevronRight aria-hidden />
            </button>
          </div>
          <label className="check auto"><input type="checkbox" checked={autoNext} onChange={event => setAutoNext(event.target.checked)} /> Automatisch weiter</label>
        </div>
      </div>

      <dialog ref={overview} className="overview" onClick={event => { if (event.target === overview.current) overview.current!.close(); }}>
        <header><h2>Folien</h2><button className="button quiet icon" onClick={() => overview.current!.close()} aria-label="Schließen"><X aria-hidden /></button></header>
        <ol>
          {slides.map((item, i) => (
            <li key={item.id}>
              <button disabled={!canOpen(i)} aria-current={i === index || undefined} onClick={() => { overview.current!.close(); goTo(i); }}>
                <span className="thumb">{item.image && <img src={item.image} alt="" loading="lazy" />}</span>
                <span>{i + 1}. {item.title || 'Ohne Titel'}</span>
              </button>
            </li>
          ))}
        </ol>
      </dialog>
    </main>
  );
}
