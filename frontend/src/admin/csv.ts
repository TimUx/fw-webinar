import type { Result } from '../../../shared/types.ts';

/** Spreadsheets execute cells that start like a formula, names come from participants */
const cell = (value: string | number) => {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

/** Table for Excel: semicolons and a byte order mark, as the German version expects */
export function createCsv(results: Result[]): string {
  const rows = results.map(result => [
    result.webinarTitle, result.name, result.email, result.score, result.totalQuestions, result.percentage,
    result.passed ? 'ja' : 'nein', new Date(result.completedAt).toLocaleString('de-DE')
  ]);
  const header = ['Webinar', 'Name', 'E-Mail', 'Richtig', 'Fragen', 'Prozent', 'Bestanden', 'Abgeschlossen am'];
  return `\uFEFF${[header, ...rows].map(row => row.map(cell).join(';')).join('\r\n')}\r\n`;
}
