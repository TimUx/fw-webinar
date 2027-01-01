import JSZip from 'jszip';

const NAMESPACES = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

export const shape = (type: string, ...lines: string[]) =>
  `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ''}</p:nvPr></p:nvSpPr>` +
  `<p:txBody>${lines.map(line => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;

const relationships = (entries: [string, string, string][]) => `<Relationships>${entries.map(([id, type, target]) =>
  `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;

interface PptxPart { shapes: string; notes?: string[]; hidden?: boolean }

/** Create a PPTX file. "order" lists the slide files in presentation order. */
export async function createPptx(slides: PptxPart[], order: number[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', `<p:presentation ${NAMESPACES}><p:sldIdLst>${
    order.map(number => `<p:sldId id="${number}" r:id="rId${number}"/>`).join('')}</p:sldIdLst></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', relationships(
    order.map(number => [`rId${number}`, 'slide', `slides/slide${number}.xml`])));
  slides.forEach(({ shapes, notes, hidden }, index) => {
    const name = `slide${index + 1}.xml`;
    zip.file(`ppt/slides/${name}`,
      `<p:sld ${NAMESPACES}${hidden ? ' show="0"' : ''}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`);
    if (!notes) return;
    zip.file(`ppt/slides/_rels/${name}.rels`, relationships([['rId3', 'notesSlide', `../notesSlides/notes${index}.xml`]]));
    zip.file(`ppt/notesSlides/notes${index}.xml`, `<p:notes ${NAMESPACES}><p:cSld><p:spTree>${
      shape('body', ...notes)}${shape('sldNum', '7')}</p:spTree></p:cSld></p:notes>`);
  });
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** Create a PDF file with one page per entry and one text line per string */
export function createPdf(pages: string[][]): string {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  pages.forEach((lines, i) => {
    const stream = `BT /F1 12 Tf 50 700 Td ${lines.map(line => `(${line}) Tj 0 -20 Td`).join(' ')} ET`;
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents ${5 + i * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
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
