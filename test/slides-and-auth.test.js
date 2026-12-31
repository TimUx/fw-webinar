const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const JSZip = require('jszip');

// The modules read their directories when they are loaded.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-webinar-slides-'));
for (const name of ['UPLOADS_DIR', 'ASSETS_DIR', 'DATA_DIR']) {
  process.env[name] = path.join(tempDir, name);
  fs.mkdirSync(process.env[name]);
}

const { analyzePresentation } = require('../backend/services/slideAnalyzer');
const { tiptapJsonToHtml } = require('../backend/renderer/slideRenderer');
const { generateToken, verifyToken } = require('../backend/utils/auth');

// On exit, because loading the backend still initializes its storage in the background.
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));

test('imports a PPTX with text and image and renders it as HTML', async () => {
  const image = Buffer.from('not decoded by the import');
  const zip = new JSZip();
  zip.file('ppt/slides/slide1.xml',
    '<p:sld><a:p><a:r><a:t>Atemschutz Grundlagen</a:t></a:r></a:p><a:blip r:embed="rId2"/></p:sld>');
  zip.file('ppt/slides/_rels/slide1.xml.rels',
    '<Relationships><Relationship Id="rId2" Type="image" Target="../media/image1.png"/></Relationships>');
  zip.file('ppt/media/image1.png', image);
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, 'test.pptx'),
    await zip.generateAsync({ type: 'nodebuffer' }));

  const slides = await analyzePresentation('test.pptx', 'webinar1', 'session1');

  assert.equal(slides.length, 1);
  assert.match(slides[0].speakerNote, /Atemschutz Grundlagen/);
  assert.deepEqual(
    fs.readFileSync(path.join(process.env.UPLOADS_DIR, 'webinar1', 'image1.png')), image);

  const content = typeof slides[0].content === 'string'
    ? JSON.parse(slides[0].content)
    : slides[0].content;
  const html = tiptapJsonToHtml(content);
  assert.match(html, /Atemschutz Grundlagen/);
  assert.match(html, /<img[^>]+src="\/uploads\/webinar1\/image1\.png"/);
});

test('signs and verifies login tokens', () => {
  const token = generateToken('admin');
  assert.equal(verifyToken(token).username, 'admin');
  assert.equal(verifyToken(`${token}x`), null);
});
