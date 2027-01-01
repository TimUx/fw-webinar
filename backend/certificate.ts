import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { config } from './config.ts';
import { readSetting } from './db.ts';
import type { ResultRow } from './results.ts';

// The fonts built into PDF cannot show all European names
const fontDir = path.join(path.dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const REGULAR = path.join(fontDir, 'DejaVuSans.ttf');
const BOLD = path.join(fontDir, 'DejaVuSansCondensed-Bold.ttf');

function findLogo(): string | null {
  const logo = readSetting<string | null>('logoPath', null);
  if (!logo || !/\.(png|jpe?g)$/i.test(logo)) return null;
  const file = path.join(config.assetsDir, path.basename(decodeURIComponent(logo)));
  return fs.existsSync(file) ? file : null;
}

/** Create the certificate of a passed webinar as PDF */
export function createCertificate(result: ResultRow): Promise<Buffer> {
  const document = new PDFDocument({
    size: 'A4', layout: 'landscape', margin: 60,
    info: { Title: `Teilnahmebescheinigung ${result.webinar_title}`, Author: readSetting('headerTitle', '') }
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    document.on('data', chunk => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });

  const { width, height } = document.page;
  const contentWidth = width - 120;
  document.rect(0, 0, 18, height).fill('#b3261e');
  const logo = findLogo();
  if (logo) {
    try {
      document.image(logo, width - 180, 50, { fit: [120, 80], align: 'right' });
    } catch (error) {
      console.error('Logo could not be used for the certificate:', error);
    }
  }

  const date = new Date(result.completed_at).toLocaleDateString('de-DE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin'
  });
  document.fillColor('#5b6166').font(REGULAR).fontSize(13)
    .text(readSetting('headerTitle', ''), 60, 60, { width: contentWidth - 140 });
  document.fillColor('#1b1f23').font(BOLD).fontSize(34).text('Teilnahmebescheinigung', 60, 140, { width: contentWidth }).moveDown(0.5);
  document.font(REGULAR).fontSize(14).text('Hiermit wird bestätigt, dass', { width: contentWidth }).moveDown(0.6);
  document.font(BOLD).fontSize(26).text(result.name, { width: contentWidth, height: 70, ellipsis: true }).moveDown(0.5);
  document.font(REGULAR).fontSize(14).text('erfolgreich am Webinar teilgenommen hat:', { width: contentWidth }).moveDown(0.6);
  document.font(BOLD).fontSize(20).text(result.webinar_title, { width: contentWidth, height: 80, ellipsis: true }).moveDown(0.8);
  document.font(REGULAR).fontSize(13).text([
    `Abgeschlossen am ${date}`,
    result.total_questions > 0
      ? `Lernkontrolle: ${result.score} von ${result.total_questions} Fragen richtig (${result.percentage} %)`
      : 'Die vollständige Teilnahme wurde bestätigt.'
  ].join('\n'), { width: contentWidth, lineGap: 4 });
  document.fillColor('#5b6166').fontSize(9).text(
    `Automatisch erstellt, gültig ohne Unterschrift. Nachweis-Nr. ${result.id}`, 60, height - 80, { width: contentWidth });
  document.end();
  return finished;
}
