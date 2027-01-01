const path = require('path').posix;
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');

// Placeholders that repeat on every slide and are never part of the spoken text
const IGNORED_PLACEHOLDERS = new Set(['sldNum', 'ftr', 'hdr', 'dt']);
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle']);
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Prefixes like "a:" or "p:" are only a convention, therefore compare local names
const localName = node => node.localName || node.nodeName.replace(/^.*:/, '');
const children = (node, name) => Array.from(node?.childNodes || [])
  .filter(child => child.nodeType === 1 && (!name || localName(child) === name));
const child = (node, ...names) => names.reduce((current, name) => children(current, name)[0], node);

/**
 * Find all descendants with the given local name in document order.
 * "Fallback" repeats the content of the preceding "Choice" for old programs.
 */
function descendants(node, name) {
  return children(node).flatMap(element => {
    if (localName(element) === 'Fallback') return [];
    return localName(element) === name ? [element] : descendants(element, name);
  });
}

const relationshipId = (element, attribute) =>
  element.getAttributeNS(RELATIONSHIP_NS, attribute) || element.getAttribute(`r:${attribute}`);

async function readXml(zip, filename) {
  const file = zip.file(filename);
  if (!file) return null;
  const xml = (await file.async('string')).replace(/^\uFEFF/, '');
  return new DOMParser({
    onError: (level, message) => {
      if (level !== 'warning') throw new Error(`${filename} ist beschädigt: ${message}`);
    }
  }).parseFromString(xml, 'text/xml').documentElement;
}

/**
 * Read the relationships of a part as map: id -> { type, target }
 */
async function readRelationships(zip, partName) {
  const { dir, base } = path.parse(partName);
  const root = await readXml(zip, `${dir}/_rels/${base}.rels`);
  const relationships = new Map();
  for (const element of children(root, 'Relationship')) {
    if (element.getAttribute('TargetMode') === 'External') continue;
    const target = element.getAttribute('Target') || '';
    relationships.set(element.getAttribute('Id'), {
      type: (element.getAttribute('Type') || '').split('/').pop(),
      target: target.startsWith('/') ? target.slice(1) : path.join(dir, target)
    });
  }
  return relationships;
}

/**
 * Read the lines of a text body. Paragraphs and manual line breaks start a new line.
 */
function readLines(textBody) {
  return descendants(textBody, 'p').flatMap(paragraph => {
    const text = children(paragraph).map(element => {
      const name = localName(element);
      if (name === 'br') return '\n';
      if (name === 'fld' && element.getAttribute('type') === 'slidenum') return '';
      return name === 'r' || name === 'fld' ? child(element, 't')?.textContent || '' : '';
    }).join('');
    return text.split(/[\n\v]/);
  }).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * Read title and remaining text of a slide
 */
function readSlideText(root) {
  const title = [];
  const body = [];
  const visit = node => children(node).forEach(element => {
    const name = localName(element);
    if (name === 'Fallback') return;
    if (name !== 'sp' && name !== 'graphicFrame') return visit(element);

    const placeholder = child(element, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type');
    if (IGNORED_PLACEHOLDERS.has(placeholder)) return;
    const lines = descendants(element, 'txBody').flatMap(readLines);
    (TITLE_PLACEHOLDERS.has(placeholder) ? title : body).push(...lines);
  });
  visit(child(root, 'cSld', 'spTree'));
  return { title: title.join(' '), body };
}

/**
 * Read the speaker notes, which are in the "body" placeholder of the notes page
 */
function readNotes(root) {
  return descendants(root, 'sp')
    .filter(shape => child(shape, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type') === 'body')
    .flatMap(shape => descendants(shape, 'txBody').flatMap(readLines))
    .join('\n');
}

/**
 * List the slide files in the order in which they are presented.
 * The numbers in the file names only reflect when a slide was created.
 */
async function listSlideFiles(zip) {
  const presentation = await readXml(zip, 'ppt/presentation.xml');
  if (!presentation) {
    throw new Error('Die Datei ist keine gültige PowerPoint-Präsentation (.pptx).');
  }
  const relationships = await readRelationships(zip, 'ppt/presentation.xml');
  return children(child(presentation, 'sldIdLst'), 'sldId')
    .map(element => relationships.get(relationshipId(element, 'id'))?.target)
    .filter(target => target && zip.file(target));
}

/**
 * Read all slides of a PPTX file in presentation order
 * @param {Buffer} data - Content of the PPTX file
 * @returns {Promise<{zip: JSZip, slides: Array<{title: string, body: string[], notes: string, hidden: boolean, imageFiles: string[]}>}>}
 */
async function readPptx(data) {
  let zip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('Die Datei konnte nicht gelesen werden. Alte .ppt-Dateien bitte in PowerPoint als .pptx speichern.');
  }

  const slides = [];
  for (const filename of await listSlideFiles(zip)) {
    const root = await readXml(zip, filename);
    const relationships = await readRelationships(zip, filename);
    const notesFile = [...relationships.values()].find(({ type }) => type === 'notesSlide')?.target;
    const notesRoot = notesFile && await readXml(zip, notesFile);

    slides.push({
      ...readSlideText(root),
      notes: notesRoot ? readNotes(notesRoot) : '',
      hidden: ['0', 'false'].includes(root.getAttribute('show')),
      imageFiles: [...new Set(descendants(root, 'blip')
        .map(blip => relationships.get(relationshipId(blip, 'embed'))?.target)
        .filter(Boolean))]
    });
  }
  return { zip, slides };
}

module.exports = { readPptx };
