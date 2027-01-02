import { posix as path } from 'node:path';
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { HttpError } from '../errors.ts';

export interface PptxSlide {
  /** Stays the same if the slide is moved or edited in PowerPoint */
  key: string;
  /** Path inside of the PPTX file */
  filename: string;
  title: string;
  body: string[];
  notes: string;
  hidden: boolean;
}

interface Relationship { type: string; target: string }
type Parent = Node | null | undefined;

// Placeholders that repeat on every slide and are never part of the spoken text
const IGNORED_PLACEHOLDERS = new Set(['sldNum', 'ftr', 'hdr', 'dt']);
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle']);
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Prefixes like "a:" or "p:" are only a convention, therefore compare local names
const localName = (node: Node) => node.localName || node.nodeName.replace(/^.*:/, '');
const children = (node: Parent, name?: string): Element[] => Array.from(node?.childNodes ?? [])
  .filter((child): child is Element => child.nodeType === 1 && (!name || localName(child) === name));
const child = (node: Parent, ...names: string[]) =>
  names.reduce<Parent>((current, name) => children(current, name)[0], node) as Element | undefined;

/**
 * Find all descendants with the given local name in document order.
 * "Fallback" repeats the content of the preceding "Choice" for old programs.
 */
function descendants(node: Parent, name: string): Element[] {
  return children(node).flatMap(element => {
    if (localName(element) === 'Fallback') return [];
    return localName(element) === name ? [element] : descendants(element, name);
  });
}

const relationshipId = (element: Element, attribute: string) =>
  element.getAttributeNS(RELATIONSHIP_NS, attribute) || element.getAttribute(`r:${attribute}`) || '';

async function readXml(zip: JSZip, filename: string): Promise<Element | null> {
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
async function readRelationships(zip: JSZip, partName: string): Promise<Map<string, Relationship>> {
  const { dir, base } = path.parse(partName);
  const root = await readXml(zip, `${dir}/_rels/${base}.rels`);
  const relationships = new Map<string, Relationship>();
  for (const element of children(root, 'Relationship')) {
    if (element.getAttribute('TargetMode') === 'External') continue;
    const target = element.getAttribute('Target') || '';
    relationships.set(element.getAttribute('Id') || '', {
      type: (element.getAttribute('Type') || '').split('/').pop()!,
      target: target.startsWith('/') ? target.slice(1) : path.join(dir, target)
    });
  }
  return relationships;
}

/**
 * Read the lines of a text body. Paragraphs and manual line breaks start a new line.
 */
function readLines(textBody: Element): string[] {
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
function readSlideText(root: Element): { title: string; body: string[] } {
  const title: string[] = [];
  const body: string[] = [];
  const visit = (node: Parent): void => children(node).forEach(element => {
    const name = localName(element);
    if (name === 'Fallback') return;
    if (name !== 'sp' && name !== 'graphicFrame') return visit(element);

    const placeholder = child(element, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type') || '';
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
function readNotes(root: Element): string {
  return descendants(root, 'sp')
    .filter(shape => child(shape, 'nvSpPr', 'nvPr', 'ph')?.getAttribute('type') === 'body')
    .flatMap(shape => descendants(shape, 'txBody').flatMap(readLines))
    .join('\n');
}

/**
 * List the slides in the order in which they are presented.
 * The numbers in the file names only reflect when a slide was created.
 */
async function listSlides(zip: JSZip): Promise<{ key: string; filename: string }[]> {
  const presentation = await readXml(zip, 'ppt/presentation.xml');
  if (!presentation) {
    throw new HttpError(400, 'Die Datei ist keine gültige PowerPoint-Präsentation (.pptx).');
  }
  const relationships = await readRelationships(zip, 'ppt/presentation.xml');
  return children(child(presentation, 'sldIdLst'), 'sldId').flatMap(element => {
    const filename = relationships.get(relationshipId(element, 'id'))?.target;
    return filename && zip.file(filename) ? [{ key: element.getAttribute('id') || filename, filename }] : [];
  });
}

/** Read all slides of a PPTX file in presentation order */
export async function readPptx(data: Buffer): Promise<PptxSlide[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new HttpError(400, 'Die Datei konnte nicht gelesen werden. Alte .ppt-Dateien bitte in PowerPoint als .pptx speichern.');
  }

  const slides: PptxSlide[] = [];
  for (const { key, filename } of await listSlides(zip)) {
    const root = (await readXml(zip, filename))!;
    const relationships = await readRelationships(zip, filename);
    const notesFile = [...relationships.values()].find(({ type }) => type === 'notesSlide')?.target;
    const notesRoot = notesFile ? await readXml(zip, notesFile) : null;
    slides.push({
      key,
      filename,
      ...readSlideText(root),
      notes: notesRoot ? readNotes(notesRoot) : '',
      hidden: ['0', 'false'].includes(root.getAttribute('show') || '')
    });
  }
  return slides;
}
