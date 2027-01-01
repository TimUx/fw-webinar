const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { callTts } = require('../services/narration');

const router = express.Router();

/**
 * Forward a request to the TTS service and return its JSON answer
 */
const forward = (path, method) => async (req, res) => {
  try {
    const response = await callTts(path, { method });
    res.json(await response.json());
  } catch (error) {
    console.error(`TTS request ${path} failed:`, error.message);
    res.status(503).json({ status: 'unavailable', error: 'TTS-Dienst nicht erreichbar' });
  }
};

/**
 * GET /api/tts/health
 * Public, the webinar page shows a notice if the service is unavailable.
 * Participants get their audio from /api/webinar/:id/audio/:slideIndex.
 */
router.get('/health', forward('/health', 'GET'));

router.get('/cache/stats', authMiddleware, forward('/cache/stats', 'GET'));
router.post('/cache/clear', authMiddleware, forward('/cache/clear', 'POST'));

module.exports = router;
