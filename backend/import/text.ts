// Text has to be on at least this share of the pages to count as header or footer
const REPEATED_SHARE = 0.5;

/** Find lines like headers and footers that are on many pages */
function findRepeatedLines(pages: string[][]): Set<string> {
  const counts = new Map<string, number>();
  for (const lines of pages) {
    for (const line of new Set(lines)) counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const minimum = Math.max(3, Math.ceil(pages.length * REPEATED_SHARE));
  return new Set([...counts].filter(([, count]) => count >= minimum).map(([line]) => line));
}

/** Remove headers and footers, but never the whole text of a page */
export function removeRepeatedLines(pages: string[][]): string[][] {
  const repeated = findRepeatedLines(pages);
  return pages.map(lines => {
    const own = lines.filter(line => !repeated.has(line));
    return own.length > 0 ? own : lines;
  });
}

/** Split the text of a PDF page into lines without its page number, e.g. "3", "Seite 3" or "3 / 10" */
export function readPdfLines(text: string, pageNumber: number): string[] {
  const numberPattern = new RegExp(
    `^(?:(?:seite|page|folie)\\s+)?0*${pageNumber}(?:\\s*(?:/|\\||von|of)\\s*\\d+)?$`, 'i');
  return text.split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(line => line && !numberPattern.test(line));
}

/**
 * Join lines that were only wrapped because the page is not wide enough.
 * Otherwise the voice would pause in the middle of a sentence.
 */
export function joinWrappedLines(lines: string[]): string {
  return lines.join('\n')
    .replace(/(\p{Ll})-\n(?!(?:und|oder|bzw)\b)(?=\p{Ll})/gu, '$1')
    .replace(/([^.!?:;\n])\n(?=\p{Ll})/gu, '$1 ');
}
