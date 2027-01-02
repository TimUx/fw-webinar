import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Cue, PublicSlide } from '../../../shared/types.ts';
import { api, request } from '../common/api.ts';

/** Address of a very short silent WAV file */
export function createSilence(): string {
  const samples = 400;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const write = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF'); view.setUint32(4, 36 + samples, true); write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  write(36, 'data'); view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
}

interface Narration { url: string | null; cues: Cue[] }

/** Loads the narration of the slides, each one only once */
class NarrationLoader {
  private loaded = new Map<string, Promise<Narration>>();
  private base: string;
  private query: string;

  constructor(base: string, query: string) {
    this.base = base;
    this.query = query;
  }

  load(slide: PublicSlide): Promise<Narration> {
    let narration = this.loaded.get(slide.id);
    if (!narration) {
      narration = this.fetch(slide);
      // Try again next time
      narration.catch(() => this.loaded.delete(slide.id));
      this.loaded.set(slide.id, narration);
    }
    return narration;
  }

  private async fetch({ id }: PublicSlide): Promise<Narration> {
    const path = `${this.base}/slides/${encodeURIComponent(id)}`;
    const response = await request(`${path}/audio${this.query}`);
    if (response.status === 204) return { url: null, cues: [] };
    const url = URL.createObjectURL(await response.blob());
    const audioId = response.headers.get('X-Audio-Id');
    const cues = audioId
      ? await api<Cue[]>(`${path}/cues${this.query || '?'}${this.query && '&'}audio=${audioId}`).catch(() => [])
      : [];
    return { url, cues };
  }

  dispose(): void {
    for (const narration of this.loaded.values()) {
      narration.then(({ url }) => { if (url) URL.revokeObjectURL(url); }, () => {});
    }
    this.loaded.clear();
  }
}

export type NarrationState = 'loading' | 'ready' | 'silent' | 'failed';

/** Play the narration of the current slide and prepare the next one */
export function useNarration(
  audio: RefObject<HTMLAudioElement | null>, base: string, query: string,
  slide: PublicSlide, next: PublicSlide | undefined, rate: number, onEnded: () => void
) {
  const loader = useRef<NarrationLoader>(null);
  const [state, setState] = useState<NarrationState>('loading');
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [cues, setCues] = useState<Cue[]>([]);
  const [attempt, setAttempt] = useState(0);
  const wanted = useRef({ playing, rate, onEnded });
  wanted.current = { playing, rate, onEnded };
  const ready = useRef(false);

  useEffect(() => {
    loader.current = new NarrationLoader(base, query);
    return () => loader.current?.dispose();
  }, [base, query]);

  useEffect(() => {
    const element = audio.current!;
    let current = true;
    ready.current = false;
    // The event of this pause arrives later, but before the narration is loaded
    element.pause();
    setState('loading');
    setTime(0);
    setDuration(0);
    setCues([]);
    loader.current!.load(slide).then(narration => {
      if (!current) return;
      if (next) loader.current!.load(next).catch(() => {});
      if (!narration.url) return setState('silent');
      element.src = narration.url;
      element.playbackRate = element.defaultPlaybackRate = wanted.current.rate;
      setCues(narration.cues);
      setState('ready');
      ready.current = true;
      // Refused if there was no tap yet, then the play button has to be used
      if (wanted.current.playing) element.play().catch(() => { if (current) setPlaying(false); });
    }, () => { if (current) setState('failed'); });
    return () => { current = false; };
  }, [slide.id, attempt]);

  useEffect(() => {
    const element = audio.current!;
    const update = () => {
      setTime(element.currentTime);
      if (Number.isFinite(element.duration)) setDuration(element.duration);
    };
    const ended = () => wanted.current.onEnded();
    // Headphones or a phone call can pause as well. Pauses while loading the next slide do not count.
    const paused = () => { if (!element.ended && ready.current) setPlaying(false); };
    const started = () => { if (ready.current) setPlaying(true); };
    element.addEventListener('timeupdate', update);
    element.addEventListener('loadedmetadata', update);
    element.addEventListener('ended', ended);
    element.addEventListener('pause', paused);
    element.addEventListener('play', started);
    return () => {
      element.removeEventListener('timeupdate', update);
      element.removeEventListener('loadedmetadata', update);
      element.removeEventListener('ended', ended);
      element.removeEventListener('pause', paused);
      element.removeEventListener('play', started);
      element.pause();
    };
  }, []);

  useEffect(() => {
    audio.current!.playbackRate = audio.current!.defaultPlaybackRate = rate;
  }, [rate]);

  const toggle = () => {
    const element = audio.current!;
    // While loading, this only decides whether the narration starts afterwards
    const start = state === 'ready' ? element.paused : !playing;
    if (!start) element.pause();
    else if (state === 'ready') {
      if (element.ended) element.currentTime = 0;
      element.play().catch(() => setPlaying(false));
    }
    setPlaying(start);
  };
  const seek = (seconds: number) => {
    audio.current!.currentTime = seconds;
    setTime(seconds);
  };
  return { state, playing, time, duration, cues, toggle, seek, retry: () => setAttempt(value => value + 1) };
}
