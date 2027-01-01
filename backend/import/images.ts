import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { runProgram } from './process.ts';

const IMAGE_WIDTH = 1920;
const MAX_PNG_SIZE = 400 * 1024;
/**
 * LibreOffice keeps all pictures of a presentation unpacked in memory, large
 * photos need more than 20 MB each. Few slides at a time fit into small servers.
 */
const SLIDES_AT_ONCE = 6;

// Takes the place of the slides that are converted at another time, so that slide numbers stay correct
const HIDDEN_SLIDE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" show="0"><p:cSld><p:spTree>' +
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sld>';

/** Execute an action with a directory that is removed afterwards */
async function withTempDir<T>(action: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fw-webinar-'));
  try {
    return await action(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function convertToPdf(file: string, outputDir: string): Promise<string> {
  await runProgram('soffice', [
    // Own profile: works without home directory and next to other instances
    `-env:UserInstallation=${pathToFileURL(path.join(outputDir, 'profile'))}`,
    '--headless', '--nologo', '--norestore', '--nolockcheck', '--nodefault', '--nofirststartwizard',
    '--convert-to', 'pdf', '--outdir', outputDir, file
  ], { env: { HOME: outputDir } });
  const pdf = path.join(outputDir, `${path.basename(file, path.extname(file))}.pdf`);
  await fs.access(pdf).catch(() => { throw new Error('LibreOffice konnte die Präsentation nicht umwandeln.'); });
  return pdf;
}

/**
 * Render every page of a PDF. PNG keeps text sharp, pages with photos are much
 * smaller as JPEG.
 * @param firstNumber - Number of the first picture in its file name
 * @returns the file names in page order
 */
export async function renderPdf(pdf: string, outputDir: string, firstNumber = 1): Promise<string[]> {
  await fs.mkdir(outputDir, { recursive: true });
  return withTempDir(async dir => {
    const scale = ['-scale-to-x', String(IMAGE_WIDTH), '-scale-to-y', '-1'];
    await runProgram('pdftoppm', ['-png', ...scale, pdf, path.join(dir, 'page')]);
    const pages = (await fs.readdir(dir)).sort((a, b) => parseInt(a.slice(5), 10) - parseInt(b.slice(5), 10));

    const names: string[] = [];
    for (const [index, png] of pages.entries()) {
      let source = path.join(dir, png);
      const size = (await fs.stat(source)).size;
      if (size > MAX_PNG_SIZE) {
        await runProgram('pdftoppm', ['-jpeg', '-jpegopt', 'quality=88', ...scale, '-singlefile',
          '-f', String(index + 1), '-l', String(index + 1), pdf, path.join(dir, 'photo')]);
        const photo = path.join(dir, 'photo.jpg');
        if ((await fs.stat(photo)).size < size) source = photo;
      }
      const name = `slide-${String(firstNumber + index).padStart(3, '0')}${path.extname(source)}`;
      await fs.copyFile(source, path.join(outputDir, name)); // May be on another disk
      names.push(name);
    }
    return names;
  });
}

/**
 * Create a picture of the given slides of a PPTX file
 * @param slides - Paths inside of the file: "all" in presentation order and the ones to render
 */
export async function renderPptx(
  file: string, slides: { all: string[]; visible: string[] }, outputDir: string, onProgress: (done: number) => void
): Promise<string[]> {
  const zip = await JSZip.loadAsync(await fs.readFile(file));
  const originals = new Map<string, Uint8Array>();
  for (const filename of slides.all) originals.set(filename, await zip.file(filename)!.async('uint8array'));
  return withTempDir(async dir => {
    const renderGroup = async (start: number, end: number): Promise<string[]> => {
      const group = new Set(slides.visible.slice(start, end));
      for (const [filename, original] of originals) zip.file(filename, group.has(filename) ? original : HIDDEN_SLIDE);
      const part = path.join(dir, `part-${start}.pptx`);
      // LibreOffice cannot read streamed entries without compression
      const content = zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 1 } });
      await pipeline(content, createWriteStream(part));
      let names: string[];
      try {
        const pdf = await convertToPdf(part, dir);
        names = await renderPdf(pdf, outputDir, start + 1);
        await fs.rm(pdf);
      } catch (error) {
        // Probably not enough memory, so try again with less
        if (end - start === 1) throw error;
        const middle = Math.ceil((start + end) / 2);
        return [...await renderGroup(start, middle), ...await renderGroup(middle, end)];
      } finally {
        await fs.rm(part, { force: true });
      }
      // Never guess which picture belongs to which text
      if (names.length !== end - start) {
        throw new Error(`Die Folien konnten nicht zugeordnet werden (${names.length} Bilder für ${end - start} Folien).`);
      }
      onProgress(end);
      return names;
    };

    const names: string[] = [];
    for (let start = 0; start < slides.visible.length; start += SLIDES_AT_ONCE) {
      names.push(...await renderGroup(start, Math.min(start + SLIDES_AT_ONCE, slides.visible.length)));
    }
    return names;
  });
}
