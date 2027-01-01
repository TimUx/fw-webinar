const fs = require('fs').promises;
const path = require('path');
const { randomUUID } = require('crypto');
const { spawnAsync } = require('./process');

/**
 * Render every page of a PDF file as PNG image.
 * Each call uses new file names. Pictures of an earlier import are therefore
 * neither mixed in nor shown from the browser cache.
 * @param {string} pdfPath - Path to the PDF file
 * @param {string} outputDir - Directory for the images
 * @param {string} prefix - Start of the file names
 * @param {string[]} options - Additional pdftoppm options
 * @returns {Promise<Array<{path: string, filename: string, pageNumber: number}>>}
 */
async function convertPDFToImages(pdfPath, outputDir, prefix, options = []) {
  await fs.mkdir(outputDir, { recursive: true });
  const name = `${prefix}-${randomUUID().slice(0, 8)}`;
  await spawnAsync('pdftoppm', ['-png', ...options, pdfPath, path.join(outputDir, name)], { timeout: 120000 });

  return (await fs.readdir(outputDir))
    .filter(filename => filename.startsWith(`${name}-`) && filename.endsWith('.png'))
    .map(filename => ({
      path: path.join(outputDir, filename),
      filename,
      pageNumber: Number(filename.slice(name.length + 1, -4))
    }))
    .sort((a, b) => a.pageNumber - b.pageNumber);
}

module.exports = { convertPDFToImages };
