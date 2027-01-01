import type { Request, Response } from 'express';
import type { WebinarDocument } from '../../shared/types.ts';
import { HttpError } from '../errors.ts';
import { getCues, recordingPath, synthesize } from '../narration.ts';

function findSlide(document: WebinarDocument, slideId: string) {
  const slide = document.slides.find(({ id }) => id === slideId);
  if (!slide) throw new HttpError(404, 'Folie nicht gefunden');
  return slide;
}

/** Send the own recording or the generated voice of a slide, 204 if there is nothing to say */
export async function sendNarration(res: Response, document: WebinarDocument, slideId: string): Promise<void> {
  const slide = findSlide(document, slideId);
  // The text of a slide can change, so browsers ask again and get 304 if nothing changed
  res.set('Cache-Control', 'no-cache');
  if (slide.recording) {
    res.sendFile(recordingPath(slide.recording), { cacheControl: false });
  } else if (!slide.note.trim()) {
    res.status(204).end();
  } else {
    const { audio, id } = await synthesize(slide.note);
    res.set('X-Audio-Id', id).type('audio/mpeg').send(audio);
  }
}

/** Send the subtitles that match the audio with the given id */
export async function sendCues(
  req: Request<{ id: string; slideId: string }>, res: Response, document: WebinarDocument, slideId: string
): Promise<void> {
  const slide = findSlide(document, slideId);
  const audioId = String(req.query.audio ?? '');
  res.json(slide.recording || !slide.note.trim() || !audioId ? [] : await getCues(slide.note, audioId));
}
