import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeSlides, readPresentation, type MergeSummary } from './import/presentation.ts';
import type { JobHandler } from './jobs.ts';
import { pregenerate } from './narration.ts';
import { updateDraft, webinarUploadDir } from './webinars.ts';

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function describe({ added, updated, removed }: MergeSummary): string {
  if (updated === 0 && removed === 0) return `${count(added, 'Folie', 'Folien')} importiert`;
  return `${updated} übernommen, ${added} neu, ${removed} entfernt`;
}

/** Job: read an uploaded presentation into the draft of a webinar */
export const importPresentation: JobHandler = async (payload, webinarId, onProgress) => {
  const file = String(payload.file);
  const originalName = String(payload.originalName);
  const name = `import-${randomUUID().slice(0, 8)}`;
  const imageDir = path.join(webinarUploadDir(webinarId!), name);
  try {
    const imported = await readPresentation(
      file, imageDir, `/uploads/${encodeURIComponent(webinarId!)}/${name}`, onProgress);
    onProgress(95, 'Folien werden übernommen …');
    let summary!: MergeSummary;
    updateDraft(webinarId!, originalName, draft => {
      const merged = mergeSlides(draft.slides, imported, { replaceNotes: payload.replaceNotes === true });
      summary = merged.summary;
      pregenerate(merged.slides);
      return { ...draft, slides: merged.slides };
    });
    return describe(summary);
  } catch (error) {
    await fs.rm(imageDir, { recursive: true, force: true });
    throw error;
  } finally {
    // Not reached if the server stops, then the job starts again
    await fs.rm(file, { force: true });
  }
};
