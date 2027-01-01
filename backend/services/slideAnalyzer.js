const fs = require('fs').promises;
const path = require('path');
const { PDFParse } = require('pdf-parse');
const { spawnAsync } = require('../utils/process');
const { convertPDFToImages } = require('../utils/pdf-images');
const { readPptx } = require('./pptxReader');

const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, '../../uploads');
const SSE_POLL_INTERVAL = 500; // Milliseconds between progress updates

/**
 * Progress tracking for slide analysis
 */
class AnalysisProgress {
  constructor() {
    this.sessions = new Map();
  }

  create(sessionId) {
    this.sessions.set(sessionId, {
      progress: 0,
      total: 100,
      status: 'starting',
      message: 'Analyse wird gestartet...',
      slides: [],
      error: null
    });
  }

  update(sessionId, data) {
    if (this.sessions.has(sessionId)) {
      const session = this.sessions.get(sessionId);
      Object.assign(session, data);
      this.sessions.set(sessionId, session);
    }
  }

  get(sessionId) {
    return this.sessions.get(sessionId);
  }

  delete(sessionId) {
    this.sessions.delete(sessionId);
  }
}

const progressTracker = new AnalysisProgress();

/**
 * Configuration for repetitive content detection
 */
const REPETITIVE_CONTENT_CONFIG = {
  // Minimum percentage of slides that must contain the text to be considered repetitive
  minOccurrencePercentage: 0.5, // 50% of slides (lowered from 60% to catch more repetitive content)
  // Minimum percentage for known pattern matches (lower threshold)
  minPatternOccurrencePercentage: 0.3, // 30% of slides
  // Minimum text length to be considered (ignore very short text like single characters)
  minTextLength: 3,
  // Maximum text length to be considered (increased to catch longer headers/titles)
  maxTextLength: 300,
  // Patterns that indicate repetitive content (case-insensitive)
  repetitivePatterns: [
    /^\d+$/, // Pure numbers (page numbers)
    /^page\s+\d+/i, // "Page 1", "Page 2", etc.
    /^seite\s+\d+/i, // "Seite 1", "Seite 2", etc. (German)
    /^\d+\s*\/\s*\d+$/, // "1/10", "2/10", etc.
    /©\s*\d{4}/, // Copyright with year
    /\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}/, // Dates
    // Common presentation headers/titles (German)
    /^(kurs|webinar|präsentation|schulung|training)/i,
  ]
};

/**
 * Detect repetitive text elements across slides
 * Returns a Set of text strings that appear frequently across slides
 */
function detectRepetitiveText(slides) {
  if (slides.length < 2) {
    return new Set();
  }

  // Extract all text segments from each slide
  const textOccurrences = new Map();
  
  slides.forEach(slide => {
    const text = slide.text || '';
    
    // Split into lines and individual text segments
    const segments = text
      .split(/[\n\r]+/)
      .map(line => line.trim())
      .filter(line => {
        return line.length >= REPETITIVE_CONTENT_CONFIG.minTextLength &&
               line.length <= REPETITIVE_CONTENT_CONFIG.maxTextLength;
      });
    
    // Track unique segments per slide to avoid counting duplicates within same slide
    const uniqueSegments = new Set(segments);
    
    uniqueSegments.forEach(segment => {
      if (!textOccurrences.has(segment)) {
        textOccurrences.set(segment, 0);
      }
      textOccurrences.set(segment, textOccurrences.get(segment) + 1);
    });
  });

  // Find text that appears in a significant percentage of slides, but at least twice
  const minOccurrences = Math.max(2, Math.ceil(slides.length * REPETITIVE_CONTENT_CONFIG.minOccurrencePercentage));
  const repetitiveTexts = new Set();

  textOccurrences.forEach((count, text) => {
    if (count >= minOccurrences) {
      repetitiveTexts.add(text);
    } else {
      // Also check if text matches known repetitive patterns
      const matchesPattern = REPETITIVE_CONTENT_CONFIG.repetitivePatterns.some(
        pattern => pattern.test(text)
      );
      if (matchesPattern && count >= Math.max(2, Math.ceil(slides.length * REPETITIVE_CONTENT_CONFIG.minPatternOccurrencePercentage))) {
        // Lower threshold for known patterns
        repetitiveTexts.add(text);
      }
    }
  });

  return repetitiveTexts;
}

/**
 * Detect repetitive images across slides
 * Returns a Set of image filenames that appear frequently across slides
 */
function detectRepetitiveImages(slides) {
  if (slides.length < 2) {
    return new Set();
  }

  const imageOccurrences = new Map();

  slides.forEach(slide => {
    if (slide.images && slide.images.length > 0) {
      const uniqueImages = new Set(slide.images.map(img => img.filename));
      
      uniqueImages.forEach(filename => {
        if (!imageOccurrences.has(filename)) {
          imageOccurrences.set(filename, 0);
        }
        imageOccurrences.set(filename, imageOccurrences.get(filename) + 1);
      });
    }
  });

  // Find images that appear in a significant percentage of slides, but at least twice
  const minOccurrences = Math.max(2, Math.ceil(slides.length * REPETITIVE_CONTENT_CONFIG.minOccurrencePercentage));
  const repetitiveImages = new Set();

  imageOccurrences.forEach((count, filename) => {
    if (count >= minOccurrences) {
      repetitiveImages.add(filename);
    }
  });

  return repetitiveImages;
}

/**
 * Remove repetitive text from a text string
 */
function removeRepetitiveText(text, repetitiveTexts) {
  if (!text || repetitiveTexts.size === 0) {
    return text;
  }

  // Split text into lines
  let lines = text.split(/[\n\r]+/);
  
  // Filter out lines that match repetitive text
  lines = lines.filter(line => {
    const trimmedLine = line.trim();
    return !repetitiveTexts.has(trimmedLine);
  });

  return lines.join('\n').trim();
}

/**
 * Remove repetitive images from a slide's image array
 */
function removeRepetitiveImages(images, repetitiveImages) {
  if (!images || images.length === 0 || repetitiveImages.size === 0) {
    return images;
  }

  return images.filter(img => !repetitiveImages.has(img.filename));
}

/**
 * Turn the analyzed pages into the slides that are stored.
 * Headers, footers and logos that repeat on many pages are removed from the
 * visible text. Speaker notes written by the author are never changed, without
 * notes the visible text is read out.
 * @param {Array} pages - { title, text, notes, images, content } per page.
 *   content is only set if it must be kept as it is (screenshots).
 * @param {boolean} options.wrappedLines - Lines end where the page ends, not where a sentence ends (PDF)
 */
function buildSlides(pages, importMode, { wrappedLines = false } = {}) {
  const repetitiveTexts = detectRepetitiveText(pages);
  const repetitiveImages = detectRepetitiveImages(pages);

  console.log(`Detected ${repetitiveTexts.size} repetitive text elements`);
  console.log(`Detected ${repetitiveImages.size} repetitive images`);

  return pages.map(page => {
    const ownText = removeRepetitiveText(page.text, repetitiveTexts) || '';
    const text = wrappedLines ? joinWrappedLines(ownText) : ownText;
    const images = page.content ? page.images : removeRepetitiveImages(page.images, repetitiveImages);
    // The title is shown above the content, so it is not repeated there
    const visibleText = text.split('\n').filter((line, index) => index > 0 || line !== page.title).join('\n');

    return {
      title: page.title,
      content: page.content || formatSlideContentAsJSON(visibleText, images),
      speakerNote: page.notes || text,
      images,
      importMode
    };
  });
}

/**
 * Join lines that were only wrapped because the page is not wide enough.
 * Otherwise the speech output would pause in the middle of a sentence.
 */
function joinWrappedLines(text) {
  return text
    .replace(/(\p{Ll})-\n(?!(?:und|oder|bzw)\b)(?=\p{Ll})/gu, '$1')
    .replace(/([^.!?:;\n])\n(?=\p{Ll})/gu, '$1 ');
}

/**
 * Extract images from PPTX and save them
 */
async function extractImagesFromPPTX(zip, webinarId) {
  const images = [];
  const imageDir = path.join(UPLOADS_DIR, webinarId);
  
  // Create directory for images
  await fs.mkdir(imageDir, { recursive: true });
  
  // Find all image files in the PPTX
  const imageFiles = Object.keys(zip.files).filter(filename => 
    filename.startsWith('ppt/media/') && 
    /\.(png|jpg|jpeg|gif|svg)$/i.test(filename)
  );
  
  for (const filename of imageFiles) {
    const file = zip.files[filename];
    const imageData = await file.async('nodebuffer');
    const imageName = path.basename(filename);
    const imagePath = path.join(imageDir, imageName);
    
    await fs.writeFile(imagePath, imageData);
    
    images.push({
      originalPath: filename,
      filename: imageName,
      publicPath: `/uploads/${webinarId}/${imageName}`
    });
  }
  
  return images;
}

/**
 * Analyze PPTX file and extract slides with content and images
 * @param {string} filename - The PPTX filename
 * @param {string} webinarId - The webinar ID
 * @param {function} onProgress - Progress callback
 * @param {string} importMode - 'content' (default) or 'screenshot'
 */
async function analyzePPTX(filename, webinarId, onProgress, importMode = 'content') {
  const { zip, slides: allSlides } = await readPptx(await fs.readFile(path.join(UPLOADS_DIR, filename)));

  // Hidden slides are not shown in PowerPoint either
  const slides = allSlides.filter(slide => !slide.hidden);
  if (slides.length === 0) {
    throw new Error('Die Präsentation enthält keine sichtbaren Folien.');
  }
  onProgress(20, `${slides.length} Folien gefunden...`);

  const pages = slides.map((slide, index) => ({
    title: slide.title || `Folie ${index + 1}`,
    text: [slide.title, ...slide.body].filter(Boolean).join('\n'),
    notes: slide.notes
  }));

  if (importMode === 'screenshot') {
    onProgress(30, 'Erstelle Screenshots der Folien...');
    const screenshots = await extractPPTXSlideImages(filename, webinarId);

    // LibreOffice leaves out hidden slides. Never guess which picture belongs to which text.
    if (screenshots.length !== slides.length) {
      throw new Error(`Die Folien konnten nicht zugeordnet werden (${screenshots.length} Bilder für ${slides.length} Folien).`);
    }
    pages.forEach((page, index) => {
      page.images = [screenshots[index]];
      page.content = formatSlideContentAsJSON('', page.images, true);
    });
  } else {
    onProgress(30, 'Extrahiere Bilder...');
    const images = await extractImagesFromPPTX(zip, webinarId);
    pages.forEach((page, index) => {
      page.images = slides[index].imageFiles
        .map(file => images.find(image => image.originalPath === file))
        .filter(Boolean);
    });
  }

  onProgress(90, 'Entferne wiederkehrende Inhalte...');
  const result = buildSlides(pages, importMode);
  onProgress(95, 'Analyse abgeschlossen...');
  return result;
}

/**
 * Format slide content as TipTap JSON instead of HTML
 * This ensures imported PPTX/PDF content uses the same storage format as manually created slides
 * @param {string} text - Text content
 * @param {Array} images - Array of image objects
 * @param {boolean} screenshotOnly - If true, only include images (no text)
 */
function formatSlideContentAsJSON(text, images, screenshotOnly = false) {
  const content = [];
  
  // Add images first (especially important for screenshot mode)
  if (images && images.length > 0) {
    images.forEach(img => {
      content.push({
        type: 'image',
        attrs: {
          src: img.publicPath,
          alt: 'Slide Image',
          class: screenshotOnly ? 'img-full' : 'img-medium'
        }
      });
    });
  }
  
  // In screenshot mode, skip text content (text goes only to speakerNote)
  if (screenshotOnly) {
    return {
      type: 'doc',
      content: content
    };
  }
  
  // Add text content as TipTap nodes (content mode only)
  if (text) {
    const paragraphs = text.split(/\n+/).filter(p => p.trim());
    if (paragraphs.length > 0) {
      // First paragraph as heading if it's short
      if (paragraphs[0].length < 100) {
        content.push({
          type: 'heading',
          attrs: { level: 3 },
          content: [{ type: 'text', text: paragraphs[0] }]
        });
        paragraphs.shift();
      }
      
      // Rest as paragraphs
      paragraphs.forEach(p => {
        content.push({
          type: 'paragraph',
          content: [{ type: 'text', text: p }]
        });
      });
    }
  }
  
  // Return as TipTap JSON document
  return {
    type: 'doc',
    content: content
  };
}

/**
 * Extract PDF pages as images using pdftoppm
 */
async function extractPDFImages(filename, webinarId) {
  const pdfPath = path.join(UPLOADS_DIR, filename);
  const imageDir = path.join(UPLOADS_DIR, webinarId);
  
  try {
    const images = await convertPDFToImages(pdfPath, imageDir, 'page');
    return images.map(({ path: originalPath, filename, pageNumber }) => ({
      originalPath,
      filename,
      publicPath: `/uploads/${webinarId}/${filename}`,
      pageNumber
    }));
  } catch (error) {
    console.error('PDF image extraction error:', error);
    // For content mode, return empty array if extraction fails
    // For screenshot mode, this will be caught by the caller
    return [];
  }
}

/**
 * Check if a command is available in the system
 * @param {string} command - Command to check
 * @returns {Promise<boolean>} - True if command is available
 */
async function isCommandAvailable(command) {
  try {
    // Use 'which' on Unix-like systems, 'where' on Windows
    const checkCommand = process.platform === 'win32' ? 'where' : 'which';
    await spawnAsync(checkCommand, [command], { timeout: 5000 });
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Extract PPTX slides as images using LibreOffice
 * Converts PPTX to PDF, then to images using LibreOffice and pdftoppm
 */
async function extractPPTXSlideImages(filename, webinarId) {
  const { isLibreOfficeAvailable, convertPPTXToImages } = require('../utils/libreoffice-renderer');
  
  // Check if LibreOffice is available
  const hasLibreOffice = await isLibreOfficeAvailable();
  
  if (!hasLibreOffice) {
    throw new Error('LibreOffice ist nicht verfügbar. Bitte stellen Sie sicher, dass LibreOffice korrekt installiert ist.');
  }
  
  const pptxPath = path.join(UPLOADS_DIR, filename);
  const imageDir = path.join(UPLOADS_DIR, webinarId);
  
  try {
    // Convert PPTX to images using LibreOffice
    const images = await convertPPTXToImages(pptxPath, imageDir);
    
    // Return image metadata in the expected format
    return images.map((img) => ({
      originalPath: img.path,
      filename: img.filename,
      publicPath: `/uploads/${webinarId}/${img.filename}`
    }));
  } catch (error) {
    console.error('PPTX slide image extraction error:', error);
    // Re-throw with the specific error message
    throw error;
  }
}

/**
 * Analyze PDF file and extract pages with images
 * @param {string} filename - The PDF filename
 * @param {string} webinarId - The webinar ID
 * @param {function} onProgress - Progress callback
 * @param {string} importMode - 'content' (default) or 'screenshot'
 */
async function analyzePDF(filename, webinarId, onProgress, importMode = 'content') {
  // Check dependencies for screenshot mode
  if (importMode === 'screenshot') {
    const hasPdftoppm = await isCommandAvailable('pdftoppm');
    if (!hasPdftoppm) {
      throw new Error('pdftoppm ist nicht installiert. Bitte installieren Sie poppler-utils, um den Screenshot-Modus für PDF-Dateien zu verwenden.');
    }
  }
  
  const filePath = path.join(UPLOADS_DIR, filename);
  const dataBuffer = await fs.readFile(filePath);
  
  onProgress(10, 'PDF-Datei geladen...');
  
  // Parse PDF for text content using PDFParse v2 API
  const parser = new PDFParse({ data: dataBuffer });
  let textPages;
  try {
    textPages = (await parser.getText()).pages;
  } finally {
    await parser.destroy();
  }
  const pdfData = { numpages: textPages.length };
  
  onProgress(30, `PDF analysiert: ${pdfData.numpages} Seiten gefunden...`);
  
  // Extract PDF pages as images
  const pdfImages = await extractPDFImages(filename, webinarId);
  
  // In screenshot mode, images are required
  if (importMode === 'screenshot' && pdfImages.length === 0) {
    throw new Error('Keine Bilder konnten aus der PDF extrahiert werden. Stellen Sie sicher, dass pdftoppm (poppler-utils) korrekt installiert ist.');
  }
  
  onProgress(60, `${pdfImages.length} Seiten als Bilder extrahiert...`);
  
  const pages = [];
  const progressPerPage = 30 / pdfData.numpages;
  
  for (let i = 0; i < pdfData.numpages; i++) {
    const pageText = removePageNumber(textPages[i].text, i + 1);
    const pageImage = pdfImages.find(img => img.pageNumber === i + 1);
    
    // Build content as TipTap JSON
    let content;
    
    // Screenshot mode: Always use full-page image, text only in speakerNote
    if (importMode === 'screenshot') {
      if (pageImage) {
        content = {
          type: 'doc',
          content: [
            {
              type: 'image',
              attrs: {
                src: pageImage.publicPath,
                alt: `Seite ${i + 1}`,
                class: 'img-full' // Use full-size for screenshots
              }
            }
          ]
        };
      } else {
        // Fallback if image extraction failed
        content = {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{
                type: 'text',
                marks: [{ type: 'italic' }],
                text: 'Screenshot konnte nicht erstellt werden. Bitte stellen Sie sicher, dass pdftoppm installiert ist.'
              }]
            }
          ]
        };
      }
    } else {
      // Content mode (default): image and text are formatted after repeated content is removed
      content = null;
    }
    
    pages.push({
      title: `Seite ${i + 1}`,
      content,
      text: pageText,
      images: pageImage ? [pageImage] : []
    });
    
    onProgress(60 + (progressPerPage * (i + 1)), `Seite ${i + 1}/${pdfData.numpages} verarbeitet...`);
  }
  
  onProgress(90, 'Entferne wiederkehrende Inhalte...');
  
  // Filter out repetitive content (headers, footers, page numbers, etc.)
  const slides = buildSlides(pages, importMode, { wrappedLines: true });
  
  onProgress(95, 'PDF-Analyse abgeschlossen...');
  
  return slides;
}

/**
 * Remove lines that only contain the number of this page, e.g. "3", "Seite 3" or "3 / 10"
 */
function removePageNumber(text, pageNumber) {
  const pattern = new RegExp(`^(?:(?:seite|page|folie)\\s+)?0*${pageNumber}(?:\\s*(?:/|\\||von|of)\\s*\\d+)?$`, 'i');
  return text.split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(line => line && !pattern.test(line))
    .join('\n');
}

/**
 * Main analysis function
 * @param {string} filename - The file to analyze
 * @param {string} webinarId - The webinar ID
 * @param {string} sessionId - Session ID for progress tracking
 * @param {string} importMode - 'content' (default) or 'screenshot'
 */
async function analyzePresentation(filename, webinarId, sessionId, importMode = 'content') {
  const isPDF = filename.toLowerCase().endsWith('.pdf');
  
  progressTracker.create(sessionId);
  
  try {
    const onProgress = (progress, message) => {
      progressTracker.update(sessionId, {
        progress: Math.round(progress),
        message,
        status: 'processing'
      });
    };
    
    let slides;
    
    if (isPDF) {
      slides = await analyzePDF(filename, webinarId, onProgress, importMode);
    } else {
      slides = await analyzePPTX(filename, webinarId, onProgress, importMode);
    }
    
    progressTracker.update(sessionId, {
      progress: 100,
      status: 'completed',
      message: 'Analyse erfolgreich abgeschlossen',
      slides
    });
    
    return slides;
  } catch (error) {
    console.error('Analysis error:', error);
    progressTracker.update(sessionId, {
      progress: 0,
      status: 'error',
      message: error.message,
      error: error.message
    });
    throw error;
  }
}

module.exports = {
  analyzePresentation,
  progressTracker,
  SSE_POLL_INTERVAL
};
