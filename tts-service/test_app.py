"""Tests for the TTS service against the installed piper-tts package.

Only the neural network and the network access are replaced, so an incompatible
piper-tts update makes these tests fail.
"""
import io
import os
import shutil
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

TEMP_DIR = tempfile.mkdtemp(prefix='fw-webinar-tts-')
os.environ['TTS_CACHE_DIR'] = os.path.join(TEMP_DIR, 'cache')
os.environ['MODELS_DIR'] = os.path.join(TEMP_DIR, 'models')

import app as tts  # noqa: E402
from speech_text import read_sentences, split_sentences  # noqa: E402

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

    def post(self, **data):
        response = self.client.post(
            '/synthesize', json={'text': 'Hallo', 'quality': 'medium', **data})
        self.addCleanup(response.close)
        return response

    def assert_audio(self, response):
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.mimetype, 'audio/mpeg')
        # MP3 frames start with 11 set bits
        self.assertEqual(response.data[0], 0xFF)
        self.assertEqual(response.data[1] & 0xE0, 0xE0)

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
        Path(tts.get_cache_filename(['Hallo.'], 'medium')).touch()
        self.assert_audio(self.post())

    def test_speaks_every_sentence(self):
        spoken = []
        phonemize = self.voice.phonemize
        self.voice.phonemize = lambda text: spoken.append(text) or phonemize(text)
        self.assert_audio(self.post(text='Erster Satz. Zweiter Satz'))
        self.assertEqual(spoken, ['Erster Satz.', 'Zweiter Satz.'])

    def test_returns_matching_subtitles(self):
        text = 'Die PSA anlegen. Fertig'
        audio_id = self.post(text=text).headers['X-Audio-Id']
        response = self.client.post('/cues', json={'text': text, 'audioId': audio_id})
        first, second = response.json['cues']
        self.assertEqual((first['text'], second['text']), ('Die PSA anlegen.', 'Fertig'))
        self.assertEqual(first['start'], 0)
        self.assertGreater(second['start'], first['end'])
        other = self.client.post('/cues', json={'text': 'Etwas anderes', 'audioId': audio_id})
        self.assertEqual(other.json, {'cues': []})

    def test_status_counts_prepared_texts(self):
        self.client.post('/pregenerate', json={'texts': ['Eins']})
        tts.pregenerate_queue.join()
        response = self.client.post('/status', json={'texts': ['Eins', 'Zwei', '']})
        self.assertEqual(response.json, {'total': 2, 'ready': 1})

    def test_live_request_gets_medium_and_prepares_high(self):
        self.assert_audio(self.post(quality='high', live=True))
        tts.pregenerate_queue.join()
        self.assertIsNotNone(tts.get_cached_audio(['Hallo.'], 'medium'))
        self.assertIsNotNone(tts.get_cached_audio(['Hallo.'], 'high'))

    def test_background_work_waits_for_listeners(self):
        with tts.listener_waiting():
            self.assertTrue(tts.enqueue_pregeneration(['Später.']))
            time.sleep(0.2)
            self.assertIsNone(tts.get_cached_audio(['Später.'], 'high'))
        tts.pregenerate_queue.join()
        self.assertIsNotNone(tts.get_cached_audio(['Später.'], 'high'))

    def test_thread_count_respects_container_limit(self):
        limit = Path(TEMP_DIR, 'cpu.max')
        limit.write_text('100000 100000\n')
        self.assertEqual(tts.get_thread_count(limit), 1)
        limit.write_text('max 100000\n')
        self.assertEqual(tts.get_thread_count(limit), os.cpu_count())

    def test_pregenerates_each_text_once(self):
        response = self.client.post('/pregenerate', json={'texts': ['Eins', 'Zwei', ' ']})
        self.assertEqual((response.status_code, response.json), (202, {'eingereiht': 2}))
        tts.pregenerate_queue.join()
        self.assertIsNotNone(tts.get_cached_audio(['Eins.'], tts.TTS_QUALITY))
        response = self.client.post('/pregenerate', json={'texts': ['Eins', 'Zwei']})
        self.assertEqual(response.json, {'eingereiht': 0})

    def test_rejects_invalid_requests(self):
        for body in ({}, {'text': '  '}, {'text': 5}, []):
            self.assertEqual(self.client.post('/synthesize', json=body).status_code, 400)
        self.assertEqual(self.client.post('/pregenerate', json={'texts': 'x'}).status_code, 400)


class SpeechTextTest(unittest.TestCase):
    def assert_spoken(self, text, expected):
        self.assertEqual(split_sentences(text), expected)

    def test_abbreviations_do_not_split_sentences(self):
        self.assert_spoken('Prüfen Sie z. B. den Druck gem. Vorschrift. Danach z.B. die Maske.', [
            'Prüfen Sie zum Beispiel den Druck gemäß Vorschrift.',
            'Danach zum Beispiel die Maske.'])

    def test_abbreviation_at_the_end_of_a_sentence(self):
        self.assert_spoken('Schläuche, Rohre usw. Danach weiter', [
            'Schläuche, Rohre und so weiter.', 'Danach weiter.'])

    def test_numbers_and_dates_stay_together(self):
        self.assert_spoken('Am 3. Dezember sind es 1.5 bar. Ende.', [
            'Am 3. Dezember sind es 1.5 bar.', 'Ende.'])

    def test_minutes(self):
        self.assert_spoken('Nach 5 min. Pause. Nach 10 min weiter, min. 2 Helfer.', [
            'Nach 5 Minuten.', 'Pause.', 'Nach 10 Minuten weiter, mindestens 2 Helfer.'])

    def test_text_without_punctuation_is_kept(self):
        self.assert_spoken('Ein Satz. Der letzte ohne Punkt\n• Aufzählung', [
            'Ein Satz.', 'Der letzte ohne Punkt.', 'Aufzählung.'])

    def test_manual_line_breaks_inside_a_sentence(self):
        self.assert_spoken('In 30 Minuten \nwerden wir fertig.\nEnde', [
            'In 30 Minuten werden wir fertig.', 'Ende.'])

    def test_long_sentences_lose_no_words(self):
        text = ', '.join(['Wort'] * 300) + '.'
        parts = split_sentences(text)
        self.assertGreater(len(parts), 1)
        self.assertEqual(' '.join(parts), text)

    def test_returns_written_text_for_subtitles(self):
        self.assertEqual(read_sentences('Prüfen Sie z. B. die PSA usw. Danach „Halt!“ Ende'), [
            ('Prüfen Sie z. B. die PSA usw.', 'Prüfen Sie zum Beispiel die P S A und so weiter.'),
            ('Danach „Halt!“', 'Danach „Halt!“'),
            ('Ende', 'Ende.')])

    def test_own_dictionary_extends_the_shipped_one(self):
        self.assertEqual(split_sentences('Das TLF und der GW-L', {'GW-L': 'Gerätewagen Logistik', 'TLF': 'Tanker'}), [
            'Das Tanker und der Gerätewagen Logistik.'])

    def test_shipped_dictionary(self):
        self.assertEqual(split_sentences('Notruf 112, FwDV 7, 112 Liter'), [
            'Notruf eins eins zwei, Feuerwehr-Dienstvorschrift 7, 112 Liter.'])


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
