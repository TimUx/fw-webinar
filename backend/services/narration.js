const { Storage } = require('../utils/storage');

const TTS_SERVICE_URL = process.env.TTS_SERVICE_URL || 'http://localhost:5000';
const LIVE_TIMEOUT = 120000; // Milliseconds a listener waits at most
const REQUEST_TIMEOUT = 10000;
const STARTUP_RETRIES = 20; // The TTS service may start later than the backend
const STARTUP_RETRY_DELAY = 15000;

const webinarsStorage = new Storage('webinars.json');

/**
 * Call the TTS service, rejects on network errors and error responses
 */
async function callTts(path, { body, method = 'GET', timeout = REQUEST_TIMEOUT } = {}) {
  const response = await fetch(new URL(path, TTS_SERVICE_URL), {
    method,
    signal: AbortSignal.timeout(timeout),
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  if (!response.ok) {
    const details = await response.text().catch(() => '');
    throw new Error(`TTS-Dienst antwortet mit ${response.status}: ${details.slice(0, 200)}`);
  }
  return response;
}

/**
 * Get the narration for a listener. Returns the prepared high quality audio.
 * If it is not ready yet, the service quickly creates a medium quality version
 * and prepares the better one in the background.
 * @returns {Promise<Buffer>} MP3 data
 */
async function fetchNarration(text) {
  const response = await callTts('/synthesize', {
    method: 'POST',
    body: { text, live: true },
    timeout: LIVE_TIMEOUT
  });
  return Buffer.from(await response.arrayBuffer());
}

const getTexts = webinars => webinars
  .flatMap(webinar => webinar.slides || [])
  .map(slide => slide?.speakerNote)
  .filter(text => typeof text === 'string' && text.trim());

async function pregenerate(texts) {
  if (texts.length === 0) return;
  await callTts('/pregenerate', { method: 'POST', body: { texts } });
}

/**
 * Prepare the narration of one webinar in the background.
 * Failures are only logged: the audio is then created on first playback.
 */
function pregenerateWebinar(webinar) {
  return pregenerate(getTexts([webinar]))
    .catch(error => console.error('Narration could not be prepared:', error.message));
}

/**
 * Prepare the narration of all active webinars, existing audio is kept
 */
async function pregenerateAllWebinars(retries = STARTUP_RETRIES) {
  try {
    const data = await webinarsStorage.read();
    await pregenerate(getTexts((data?.webinars || []).filter(w => w.isActive !== false)));
  } catch (error) {
    if (retries <= 0) {
      console.error('Narration could not be prepared:', error.message);
      return;
    }
    setTimeout(() => pregenerateAllWebinars(retries - 1), STARTUP_RETRY_DELAY).unref();
  }
}

module.exports = { callTts, fetchNarration, pregenerateWebinar, pregenerateAllWebinars };
