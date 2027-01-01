/**
 * Piper TTS Module for Webinar Platform
 * Handles text-to-speech synthesis using Piper TTS backend
 */

class PiperTTSService {
  constructor(apiBase) {
    this.apiBase = apiBase;
    this.audio = null;
    this.playbackId = 0; // Increased on every start and stop, outdated playbacks end themselves
    this.prefetched = new Map();
  }

  /**
   * Check if TTS service is available
   */
  async checkHealth() {
    try {
      const response = await fetch(`${this.apiBase}/tts/health`);
      const health = await response.json();
      return health.status === 'ok' || health.status === 'degraded';
    } catch (error) {
      console.error('TTS service health check failed:', error);
      return false;
    }
  }

  /**
   * Load the narration of a slide
   * @returns {Promise<Blob|null>} Audio, or null if the slide has no text
   */
  async loadSlide(webinarId, slideIndex) {
    const response = await fetch(
      `${this.apiBase}/webinar/${encodeURIComponent(webinarId)}/audio/${slideIndex}`);
    if (response.status === 204) return null;
    if (!response.ok) throw new Error(`Narration request failed: ${response.status}`);
    return response.blob();
  }

  /**
   * Load the narration of the next slide in advance, so that it starts without delay
   */
  prefetchSlide(webinarId, slideIndex) {
    const key = `${webinarId}/${slideIndex}`;
    if (this.prefetched.has(key)) return;
    const request = this.loadSlide(webinarId, slideIndex);
    request.catch(() => this.prefetched.delete(key)); // Loaded again when it is needed
    this.prefetched.clear(); // Only the next slide is kept
    this.prefetched.set(key, request);
  }

  /**
   * Play the narration of a slide. Ends any narration that is still running.
   * @returns {Promise<boolean>} true if played to the end, false if it was stopped
   */
  async playSlide(webinarId, slideIndex) {
    this.stop();
    const playbackId = this.playbackId;

    const prefetched = this.prefetched.get(`${webinarId}/${slideIndex}`);
    const audioBlob = await (prefetched || this.loadSlide(webinarId, slideIndex));
    if (playbackId !== this.playbackId) return false; // Another slide was opened while loading
    if (!audioBlob) return true;

    const audioUrl = URL.createObjectURL(audioBlob);
    const audio = new Audio(audioUrl);
    this.audio = audio;
    try {
      await new Promise((resolve, reject) => {
        audio.onended = resolve;
        audio.onerror = () => reject(new Error('Audio could not be played'));
        this.cancelPlayback = resolve;
        audio.play().catch(reject);
      });
    } catch (error) {
      // Stopping interrupts play(), which is not an error
      if (playbackId === this.playbackId) throw error;
    } finally {
      URL.revokeObjectURL(audioUrl);
    }
    return playbackId === this.playbackId;
  }

  /**
   * Stop current playback
   */
  stop() {
    this.playbackId++;
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
      this.cancelPlayback();
    }
  }
}

// Export for use in webinar.js
window.PiperTTSService = PiperTTSService;
