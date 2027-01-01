import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFParse } from 'pdf-parse';
import type { Slide } from '../../shared/types.ts';
import { renderPdf, renderPptx } from './images.ts';
import { readPptx, type PptxSlide } from './pptx.ts';
import { joinWrappedLines, readPdfLines, removeRepeatedLines } from './text.ts';

export interface ImportedSlide {
  key: string;
  title: string;
  text: string;
  notes: string;
  image: string;
}

interface Page { key: string; title: string; text: string; notes: string }

function readPptxPages(slides: PptxSlide[]): Page[] {
  const bodies = removeRepeatedLines(slides.map(slide => slide.body));
  return slides.map((slide, index) => ({
    key: slide.key,
    title: slide.title || `Folie ${index + 1}`,
    text: [slide.title, ...bodies[index]].filter(Boolean).join('\n'),
    notes: slide.notes
  }));
}

async function readPdfPages(file: string): Promise<Page[]> {
  const parser = new PDFParse({ data: await fs.readFile(file) });
  try {
    const { pages } = await parser.getText();
    const lines = removeRepeatedLines(pages.map((page, index) => readPdfLines(page.text, index + 1)));
    return lines.map((pageLines, index) => ({
      key: `page-${index + 1}`,
      title: pageLines[0] && pageLines[0].length <= 80 ? pageLines[0] : `Seite ${index + 1}`,
      text: joinWrappedLines(pageLines),
      notes: ''
    }));
  } finally {
    await parser.destroy();
  }
}

/**
 * Read a PPTX or PDF file and create a picture of every slide
 * @param imageDir - New directory for the pictures
 * @param imageUrl - Public address of this directory
 */
export async function readPresentation(
  file: string, imageDir: string, imageUrl: string, onProgress: (progress: number, message: string) => void
): Promise<ImportedSlide[]> {
  onProgress(5, 'Texte und Notizen werden gelesen …');
  let pages: Page[];
  let render: () => Promise<string[]>;
  if (file.toLowerCase().endsWith('.pdf')) {
    pages = await readPdfPages(file);
    render = () => {
      onProgress(30, `${pages.length} Folienbilder werden erstellt …`);
      return renderPdf(file, imageDir);
    };
  } else {
    const all = await readPptx(await fs.readFile(file));
    // Hidden slides are not shown in PowerPoint either
    const visible = all.filter(slide => !slide.hidden);
    pages = readPptxPages(visible);
    const showProgress = (done: number) =>
      onProgress(10 + (done / visible.length) * 85, `${done} von ${visible.length} Folien umgewandelt …`);
    render = () => {
      showProgress(0);
      const filenames = { all: all.map(({ filename }) => filename), visible: visible.map(({ filename }) => filename) };
      return renderPptx(file, filenames, imageDir, showProgress);
    };
  }
  if (pages.length === 0) throw new Error('Die Präsentation enthält keine sichtbaren Folien.');

  const images = await render();
  if (images.length !== pages.length) {
    throw new Error(`Die Folien konnten nicht zugeordnet werden (${images.length} Bilder für ${pages.length} Folien).`);
  }
  return pages.map((page, index) => ({ ...page, image: `${imageUrl}/${images[index]}` }));
}

/** Key of slides taken over from version 1.x, where only the position is known */
export const LEGACY_KEY = 'legacy-';

export interface MergeSummary { added: number; updated: number; removed: number }

const baseName = (image: string | null) => image && path.basename(image);

/**
 * Take over a new version of the presentation. Texts, recordings and slides
 * that were created by hand are kept.
 * @param options.replaceNotes - Also replace texts that were changed by hand
 */
export function mergeSlides(
  existing: Slide[], imported: ImportedSlide[], { replaceNotes = false } = {}
): { slides: Slide[]; summary: MergeSummary } {
  const remaining = existing.filter(slide => slide.sourceKey !== null);
  const take = (matches: (slide: Slide) => boolean) => {
    const index = remaining.findIndex(matches);
    return index === -1 ? undefined : remaining.splice(index, 1)[0];
  };
  // Exact matches first. The page numbers of a PDF shift if a page is inserted.
  const found = new Map<ImportedSlide, Slide>();
  const rules: ((slide: Slide, next: ImportedSlide) => boolean)[] = [
    (slide, next) => slide.sourceKey === next.key && slide.sourceText === next.text,
    (slide, next) => Boolean(next.text) && slide.sourceText === next.text,
    (slide, next) => slide.sourceKey === next.key && (!next.key.startsWith('page-') || slide.title === next.title)
  ];
  if (remaining.length === imported.length) {
    rules.push((slide, next) => slide.sourceKey === `${LEGACY_KEY}${imported.indexOf(next)}`);
  }
  for (const rule of rules) {
    for (const next of imported) {
      if (found.has(next)) continue;
      const match = take(slide => rule(slide, next));
      if (match) found.set(next, match);
    }
  }

  const slides = imported.map((next): Slide => {
    const previous = found.get(next);
    const fromFile = { note: next.notes || next.text, noteSource: next.notes ? 'notes' : 'slide' } as const;
    const keepNote = previous && previous.noteSource === 'manual' && !replaceNotes;
    return {
      id: previous?.id ?? randomUUID(),
      title: next.title,
      image: next.image,
      content: null,
      ...(keepNote ? { note: previous.note, noteSource: previous.noteSource } : fromFile),
      recording: previous?.recording ?? null,
      sourceKey: next.key,
      sourceText: next.text
    };
  });

  // Slides created by hand stay behind the slide they followed before
  existing.forEach((slide, index) => {
    if (slide.sourceKey !== null) return;
    const before = existing.slice(0, index).reverse().find(other => slides.some(({ id }) => id === other.id));
    slides.splice(before ? slides.findIndex(({ id }) => id === before.id) + 1 : 0, 0, slide);
  });
  return {
    slides,
    summary: { added: imported.length - found.size, updated: found.size, removed: remaining.length }
  };
}

/** Directories of pictures that are still in use, e.g. "import-1a2b" */
export const usedImageDirs = (slides: Slide[]) =>
  new Set(slides.map(({ image }) => image && baseName(path.dirname(image))).filter(Boolean));
