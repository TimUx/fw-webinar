const fs = require('fs').promises;
const path = require('path');
const { spawnAsync } = require('./process');
const { convertPDFToImages } = require('./pdf-images');

/**
 * Check if LibreOffice is available in the system
 * @returns {Promise<boolean>}
 */
async function isLibreOfficeAvailable() {
  try {
    // Try to run soffice --version
    await spawnAsync('soffice', ['--version'], { timeout: 5000 });
    return true;
  } catch (error) {
    console.error('LibreOffice check failed:', error);
    return false;
  }
}

/**
 * Convert PPTX file to images using LibreOffice
 * Uses LibreOffice headless mode to export slides as PNG images
 * Optimized for FullHD resolution (1920x1080) to match monitor display
 * 
 * @param {string} pptxPath - Path to PPTX file
 * @param {string} outputDir - Directory to save screenshots
 * @returns {Promise<Array>} Array of image metadata
 */
async function convertPPTXToImages(pptxPath, outputDir) {
  let tempDir;
  try {
    // Create output directory
    await fs.mkdir(outputDir, { recursive: true });
    
    console.log(`Converting PPTX to images: ${pptxPath}`);
    console.log(`Output directory: ${outputDir}`);
    
    // Create a temporary directory for LibreOffice conversion
    tempDir = await fs.mkdtemp(path.join(outputDir, '.tmp-'));
    
    // Convert PPTX to PDF first (more reliable and maintains formatting)
    console.log('Step 1: Converting PPTX to PDF with high quality settings...');
    
    // Use LibreOffice with optimized settings for quality and formatting preservation
    await spawnAsync('soffice', [
      '--headless',
      '--invisible',
      '--nocrashreport',
      '--nodefault',
      '--nofirststartwizard',
      '--nolockcheck',
      '--nologo',
      '--norestore',
      '--convert-to', 'pdf',
      '--outdir', tempDir,
      pptxPath
    ], { timeout: 120000 });
    
    // Check if PDF was created
    const pdfFiles = await fs.readdir(tempDir);
    const generatedPdf = pdfFiles.find(f => f.endsWith('.pdf'));
    
    if (!generatedPdf) {
      throw new Error('LibreOffice could not create PDF file');
    }
    
    const actualPdfPath = path.join(tempDir, generatedPdf);
    console.log(`PDF created: ${actualPdfPath}`);
    
    // Convert PDF to images using pdftoppm with FullHD-optimized settings
    console.log('Step 2: Converting PDF to FullHD images (1920x1080)...');
    // Calculate DPI for FullHD output
    // Standard presentation is 10 inches wide, so for 1920px we need ~192 DPI
    // We use 200 DPI for good quality while maintaining reasonable file sizes
    // This produces images close to 1920x1080 depending on slide aspect ratio
    const images = await convertPDFToImages(actualPdfPath, outputDir, 'slide', ['-r', '200']);
    console.log(`Generated ${images.length} slide images`);
    return images;
  } catch (error) {
    console.error('Error converting PPTX with LibreOffice:', error);
    throw error;
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  convertPPTXToImages,
  isLibreOfficeAvailable
};
