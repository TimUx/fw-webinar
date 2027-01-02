import { useEffect, useRef, useState } from 'react';
import { AudioLines, Check, Mic, Square, Trash2, Upload, Volume2 } from 'lucide-react';
import type { Slide } from '../../../shared/types.ts';
import { request, uploadFile } from '../common/api.ts';
import { FileButton, useAction } from './ui.tsx';

const AUDIO_TYPES = '.mp3,.m4a,.ogg,.wav,.webm';
// All browsers can play the first one, but not all can record it
const RECORDING_TYPES = [['audio/mp4;codecs=mp4a.40.2', 'm4a'], ['audio/webm', 'webm'], ['audio/mp4', 'm4a']];
const WORDS_PER_MINUTE = 130;

interface Props {
  webinarId: string;
  slide: Slide;
  disabled: boolean;
  onChange: (values: Partial<Slide>) => void;
}

export function NarrationPanel({ webinarId, slide, disabled, onChange }: Props) {
  const { busy, run } = useAction();
  const player = useRef<HTMLAudioElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  useEffect(() => () => {
    // Recordings that are not finished when another slide is opened are discarded
    if (recorder.current) recorder.current.onstop = null;
    recorder.current?.stream.getTracks().forEach(track => track.stop());
    player.current?.pause();
  }, []);

  const play = async (blob: Blob) => {
    const element = player.current!;
    const url = URL.createObjectURL(blob);
    element.src = url;
    element.onpause = () => { setPlaying(false); URL.revokeObjectURL(url); };
    await element.play();
    setPlaying(true);
  };
  const listen = () => run(async () => {
    if (playing) return player.current!.pause();
    const response = slide.recording
      ? await request(`/admin/webinars/${webinarId}/slides/${slide.id}/audio`)
      : await request('/admin/speak', { body: { text: slide.note } });
    await play(await response.blob());
  });
  const upload = async (file: Blob, name: string) => {
    const { url } = await uploadFile<{ url: string }>(`/admin/webinars/${webinarId}/recordings`, file, { name });
    onChange({ recording: url });
  };
  const record = () => run(async () => {
    if (recording) return recorder.current!.stop();
    if (!navigator.mediaDevices) throw new Error('Aufnehmen geht nur über eine sichere Verbindung (https).');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      .catch(() => { throw new Error('Der Browser hat keinen Zugriff auf das Mikrofon.'); });
    const [mimeType, extension] = RECORDING_TYPES.find(([type]) => MediaRecorder.isTypeSupported(type)) ?? ['', 'webm'];
    const next = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    next.ondataavailable = event => chunks.push(event.data);
    next.onstop = () => {
      stream.getTracks().forEach(track => track.stop());
      setRecording(false);
      run(() => upload(new Blob(chunks, { type: next.mimeType }), `aufnahme.${extension}`));
    };
    recorder.current = next;
    next.start();
    setRecording(true);
  });

  const words = slide.note.trim().split(/\s+/).filter(Boolean).length;
  const seconds = Math.round((words / WORDS_PER_MINUTE) * 60);
  return (
    <section className="narration" aria-labelledby="narration-title">
      <audio ref={player} hidden />
      <h2 id="narration-title">Sprechtext</h2>
      {slide.noteSource === 'slide' && !slide.recording && (
        <div className="notice warn">
          <p>Diese Folie hatte keine Notizen. Der Text stammt von der Folie, bitte prüfe ihn.</p>
          <button className="button small" disabled={disabled} onClick={() => onChange({ noteSource: 'manual' })}><Check aria-hidden /> Passt so</button>
        </div>
      )}
      <textarea
        className="input" rows={12} value={slide.note} disabled={disabled} maxLength={20_000} aria-labelledby="narration-title"
        placeholder="Was soll zu dieser Folie gesagt werden? Ohne Text bleibt die Folie stumm."
        onChange={event => onChange({ note: event.target.value, noteSource: 'manual' })}
      />
      <div className="row between">
        <span className="hint">{words} Wörter, etwa {seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`}</span>
        <button className="button" onClick={listen} disabled={(busy && !playing) || (!slide.recording && !slide.note.trim())}>
          {playing ? <><Square aria-hidden /> Anhalten</> : <><Volume2 aria-hidden /> {busy ? 'Wird vorbereitet …' : 'Anhören'}</>}
        </button>
      </div>
      <h3>Eigene Aufnahme</h3>
      {slide.recording ? (
        <div className="row between">
          <span className="with-icon"><AudioLines aria-hidden /> Aufnahme ersetzt die Computerstimme</span>
          <button className="button small danger" onClick={() => onChange({ recording: null })} disabled={disabled}><Trash2 aria-hidden /> Entfernen</button>
        </div>
      ) : (
        <div className="row">
          <button className={`button small${recording ? ' primary' : ''}`} onClick={record} disabled={disabled || (busy && !recording)}>
            {recording ? <><Square aria-hidden /> Aufnahme beenden</> : <><Mic aria-hidden /> Aufnehmen</>}
          </button>
          <FileButton className="button small" accept={AUDIO_TYPES} disabled={disabled || busy || recording} onFile={file => run(() => upload(file, file.name))}><Upload aria-hidden /> Datei</FileButton>
        </div>
      )}
    </section>
  );
}
