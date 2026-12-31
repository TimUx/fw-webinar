"""Tests for the TTS service against the installed piper-tts package.

Only the neural network and the network access are replaced, so an incompatible
piper-tts update makes these tests fail.
"""
import io
import os
import shutil
import tempfile
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

TEMP_DIR = tempfile.mkdtemp(prefix='fw-webinar-tts-')
os.environ['TTS_CACHE_DIR'] = os.path.join(TEMP_DIR, 'cache')
os.environ['MODELS_DIR'] = os.path.join(TEMP_DIR, 'models')

import app as tts  # noqa: E402

SAMPLE_RATE = 22050


def tearDownModule():
    shutil.rmtree(TEMP_DIR, ignore_errors=True)


def make_voice():
    """Real PiperVoice whose phonemizer and model are stubbed."""
    voice = object.__new__(tts.PiperVoice)
    voice.config = SimpleNamespace(sample_rate=SAMPLE_RATE)
    voice.phonemize = lambda text: [['a']]
    voice.phonemes_to_ids = lambda phonemes: [1]
    voice.phoneme_ids_to_audio = lambda *args, **kwargs: np.full(1000, 0.5, dtype=np.float32)
    return voice


class SynthesizeTest(unittest.TestCase):
    def setUp(self):
        for path in Path(tts.CACHE_DIR).iterdir():
            path.unlink()
        self.voice = make_voice()
        for name, value in (('ensure_models_available', True), ('get_voice', self.voice)):
            patcher = mock.patch.object(tts, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.client = tts.app.test_client()

    def post(self):
        response = self.client.post('/synthesize', json={'text': 'Hallo', 'quality': 'medium'})
        self.addCleanup(response.close)
        return response

    def assert_audio(self, response):
        self.assertEqual(response.status_code, 200, response.data)
        with wave.open(io.BytesIO(response.data)) as wav:
            self.assertEqual(wav.getframerate(), SAMPLE_RATE)
            self.assertEqual(wav.getnframes(), 1000)

    def test_returns_audio_and_caches_it(self):
        self.assert_audio(self.post())
        self.voice.phonemize = mock.Mock(side_effect=AssertionError('not cached'))
        self.assert_audio(self.post())

    def test_failed_synthesis_is_not_cached(self):
        with mock.patch.object(self.voice, 'phonemize', side_effect=RuntimeError('boom')):
            self.assertEqual(self.post().status_code, 500)
        self.assertEqual(os.listdir(tts.CACHE_DIR), [])
        self.assert_audio(self.post())

    def test_empty_cache_file_is_regenerated(self):
        Path(tts.get_cache_filename('Hallo', 'medium')).touch()
        self.assert_audio(self.post())


class DownloadModelTest(unittest.TestCase):
    def test_downloads_model_and_config(self):
        def fake_urlopen(url):
            response = io.BytesIO(b'data')
            response.headers = {'Content-Length': '4'}
            return response

        with mock.patch('piper_tts.download_voices.urlopen', side_effect=fake_urlopen):
            self.assertTrue(tts.download_model('medium'))
        model = Path(tts.get_model_path('medium'))
        self.assertTrue(model.is_file())
        self.assertTrue(Path(f'{model}.json').is_file())


if __name__ == '__main__':
    unittest.main()
