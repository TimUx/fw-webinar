import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Slide } from '../shared/types.ts';
import { readPptx } from '../backend/import/pptx.ts';
import { mergeSlides, type ImportedSlide } from '../backend/import/presentation.ts';
import { joinWrappedLines, readPdfLines, removeRepeatedLines } from '../backend/import/text.ts';
import { createPptx, shape } from './files.ts';

test('reads slides in presentation order with title, text and notes', async () => {
  const slides = await readPptx(await createPptx([
    { shapes: shape('body', 'Erster &amp; wichtig') + shape('title', 'Start') + shape('sldNum', '1'), notes: ['Willkommen.', 'Los'] },
    { shapes: shape('title', 'Ende') },
    { shapes: shape('title', 'Geheim'), hidden: true }
  ], [1, 3, 2]));
  assert.deepEqual(slides, [
    { key: '1', filename: 'ppt/slides/slide1.xml', title: 'Start', body: ['Erster & wichtig'], notes: 'Willkommen.\nLos', hidden: false },
    { key: '3', filename: 'ppt/slides/slide3.xml', title: 'Geheim', body: [], notes: '', hidden: true },
    { key: '2', filename: 'ppt/slides/slide2.xml', title: 'Ende', body: [], notes: '', hidden: false }
  ]);
});

test('reports files that are not PPTX', async () => {
  await assert.rejects(readPptx(Buffer.from('alt')), /als \.pptx speichern/);
});

test('cleans up the text of PDF pages', () => {
  assert.deepEqual(readPdfLines('Titel\n112\nSeite 3 / 10\n3', 3), ['Titel', '112']);
  assert.equal(joinWrappedLines(['Der Atem-', 'schutz ist', 'wichtig.', 'Neu']), 'Der Atemschutz ist wichtig.\nNeu');
  assert.deepEqual(removeRepeatedLines([['Kopf', 'a'], ['Kopf', 'b'], ['Kopf'], ['c']]), [['a'], ['b'], ['Kopf'], ['c']]);
});

const imported = (key: string, text: string, notes = ''): ImportedSlide =>
  ({ key, title: text, text, notes, image: `/uploads/w/import-neu/${key}.png` });
const describe = (slides: Slide[]) => slides.map(({ title, note, noteSource }) => [title, note, noteSource]);

test('a new version of the file keeps own texts, recordings and slides', () => {
  const first = mergeSlides([], [imported('1', 'Eins', 'Notiz eins'), imported('2', 'Zwei'), imported('3', 'Drei')]).slides;
  assert.deepEqual(describe(first), [['Eins', 'Notiz eins', 'notes'], ['Zwei', 'Zwei', 'slide'], ['Drei', 'Drei', 'slide']]);

  const edited: Slide[] = [
    first[0], { ...first[1], note: 'Eigener Text', noteSource: 'manual', recording: '/uploads/w/media/a.mp3' },
    { ...first[1], id: 'eigene', title: 'Eigene', note: 'Von Hand', noteSource: 'manual', image: null, sourceKey: null, sourceText: null }, first[2]
  ];
  const { slides, summary } = mergeSlides(edited, [
    imported('4', 'Neu'), imported('2', 'Zwei geändert', 'Notiz zwei'), imported('1', 'Eins', 'Notiz neu')]);
  assert.deepEqual(describe(slides), [
    ['Neu', 'Neu', 'slide'],
    ['Zwei geändert', 'Eigener Text', 'manual'],
    ['Eigene', 'Von Hand', 'manual'],
    ['Eins', 'Notiz neu', 'notes']
  ]);
  assert.equal(slides[1].id, first[1].id);
  assert.equal(slides[1].recording, '/uploads/w/media/a.mp3');
  assert.deepEqual(summary, { added: 1, updated: 2, removed: 1 });

  const replaced = mergeSlides(edited, [imported('2', 'Zwei', 'Notiz zwei')], { replaceNotes: true });
  assert.equal(replaced.slides[0].note, 'Notiz zwei');
});

test('an inserted PDF page does not move the texts of the others', () => {
  const pages = (...texts: string[]) => texts.map((text, index) => imported(`page-${index + 1}`, text));
  const first = mergeSlides([], pages('Eins', 'Zwei')).slides.map((slide): Slide =>
    ({ ...slide, note: `Mein ${slide.title}`, noteSource: 'manual' }));
  const { slides } = mergeSlides(first, pages('Eins', 'Eingefügt', 'Zwei'));
  assert.deepEqual(slides.map(slide => slide.note), ['Mein Eins', 'Eingefügt', 'Mein Zwei']);
});
