const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const JSZip = require('jszip');
const { TEST_ENV } = require('./helpers');

// The modules read their directories when they are loaded.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-webinar-slides-'));
for (const name of ['UPLOADS_DIR', 'ASSETS_DIR', 'DATA_DIR']) {
  process.env[name] = path.join(tempDir, name);
  fs.mkdirSync(process.env[name]);
}

Object.assign(process.env, TEST_ENV);

const { analyzePresentation } = require('../backend/services/slideAnalyzer');
const { tiptapJsonToHtml } = require('../backend/renderer/slideRenderer');
const { generateToken, verifyToken } = require('../backend/utils/auth');

// On exit, because loading the backend still initializes its storage in the background.
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));

const NAMESPACES = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const shape = (type, ...lines) => `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ''}</p:nvPr></p:nvSpPr>` +
  `<p:txBody>${lines.map(line => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
const relationships = entries => `<Relationships>${entries.map(([id, type, target]) =>
  `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;

/**
 * Create a PPTX file. "order" lists the slide files in presentation order.
 */
async function writePptx(filename, slides, order) {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', `<p:presentation ${NAMESPACES}><p:sldIdLst>${
    order.map(number => `<p:sldId id="${number}" r:id="rId${number}"/>`).join('')}</p:sldIdLst></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', relationships(
    order.map(number => [`rId${number}`, 'slide', `slides/slide${number}.xml`])));
  slides.forEach(({ shapes, notes, hidden, image }, index) => {
    const name = `slide${index + 1}.xml`;
    zip.file(`ppt/slides/${name}`, `<p:sld ${NAMESPACES}${hidden ? ' show="0"' : ''}><p:cSld><p:spTree>${shapes}${
      image ? '<p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>' : ''}</p:spTree></p:cSld></p:sld>`);
    zip.file(`ppt/slides/_rels/${name}.rels`, relationships([
      ...(image ? [['rId2', 'image', '../media/image1.png']] : []),
      ...(notes ? [['rId3', 'notesSlide', `../notesSlides/notesSlide${index + 1}.xml`]] : [])
    ]));
    if (notes) {
      zip.file(`ppt/notesSlides/notesSlide${index + 1}.xml`, `<p:notes ${NAMESPACES}><p:cSld><p:spTree>${
        shape('body', ...notes)}${shape('sldNum', '7')}</p:spTree></p:cSld></p:notes>`);
    }
    if (image) zip.file('ppt/media/image1.png', image);
  });
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, filename), await zip.generateAsync({ type: 'nodebuffer' }));
}

test('imports a PPTX with text and image and renders it as HTML', async () => {
  const image = Buffer.from('not decoded by the import');
  await writePptx('test.pptx', [{ shapes: shape('title', 'Atemschutz Grundlagen') + shape('', 'Maske'), image }], [1]);

  const slides = await analyzePresentation('test.pptx', 'webinar1', 'session1');

  assert.equal(slides.length, 1);
  assert.equal(slides[0].title, 'Atemschutz Grundlagen');
  assert.equal(slides[0].speakerNote, 'Atemschutz Grundlagen\nMaske');
  assert.deepEqual(
    fs.readFileSync(path.join(process.env.UPLOADS_DIR, 'webinar1', 'image1.png')), image);

  const content = typeof slides[0].content === 'string'
    ? JSON.parse(slides[0].content)
    : slides[0].content;
  const html = tiptapJsonToHtml(content);
  assert.match(html, /Maske/);
  assert.match(html, /<img[^>]+src="\/uploads\/webinar1\/image1\.png"/);
});

test('imports slides in presentation order with title and notes', async () => {
  await writePptx('ordnung.pptx', [
    { shapes: shape('body', 'Erster &amp; wichtig') + shape('title', 'Start') + shape('sldNum', '1'), notes: ['Willkommen.', 'Los geht es'] },
    { shapes: shape('title', 'Ende') + shape('', 'Schluss') },
    { shapes: shape('title', 'Geheim'), hidden: true, notes: ['Nicht vorlesen'] },
    { shapes: shape('title', 'Mitte'), notes: ['Notiz Mitte'] }
  ], [1, 4, 3, 2]);

  const slides = await analyzePresentation('ordnung.pptx', 'webinar2', 'session2');
  assert.deepEqual(slides.map(({ title, speakerNote }) => [title, speakerNote]), [
    ['Start', 'Willkommen.\nLos geht es'],
    ['Mitte', 'Notiz Mitte'],
    ['Ende', 'Ende\nSchluss']
  ]);
  assert.match(tiptapJsonToHtml(slides[0].content), /Erster &amp; wichtig/);
});

test('reports files that are not PPTX', async () => {
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, 'alt.ppt'), 'alt');
  await assert.rejects(analyzePresentation('alt.ppt', 'webinar3', 'session3'), /als \.pptx speichern/);
});

/**
 * Create a PDF file with one text line per entry
 */
function createPdf(pages) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  pages.forEach((lines, i) => {
    const stream = `BT /F1 12 Tf 50 700 Td ${lines.map(line => `(${line}) Tj 0 -20 Td`).join(' ')} ET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents ${5 + i * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
      `<</Length ${stream.length}>>stream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj${object}endobj\n`;
    return offset;
  });
  const start = pdf.length;
  return `${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset =>
    `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
}

test('assigns PDF text to the right page', async () => {
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, 'seiten.pdf'), createPdf([
    ['Kopfzeile', 'Nur eine Zeile', '1 / 3'],
    ['Kopfzeile', 'Der Satz geht', 'hier weiter.', 'Neu', 'Noch mehr', 'Text', '2 / 3'],
    ['Kopfzeile', 'Schluss', '3 / 3']
  ]));
  const slides = await analyzePresentation('seiten.pdf', 'webinar4', 'session4');
  assert.deepEqual(slides.map(slide => slide.speakerNote), [
    'Nur eine Zeile', 'Der Satz geht hier weiter.\nNeu\nNoch mehr\nText', 'Schluss'
  ]);
});

test('signs and verifies login tokens', () => {
  const token = generateToken('admin');
  assert.equal(verifyToken(token).username, 'admin');
  assert.equal(verifyToken(`${token}x`), null);
});
