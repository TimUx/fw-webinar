#!/usr/bin/env python3
"""
Piper TTS Service for Webinar Platform
Provides text-to-speech synthesis using Piper TTS (https://github.com/rhasspy/piper)
"""
import io
import json
import math
import os
import hashlib
import queue
import tempfile
import wave
import threading
from contextlib import contextmanager
from pathlib import Path
import lameenc
import onnxruntime
from flask import Flask, request, jsonify, send_file
from piper_tts import PiperVoice
from piper_tts.download_voices import download_voice

from speech_text import DEFAULT_DICTIONARY, read_sentences, split_sentences

app = Flask(__name__)

# Configuration
CACHE_DIR = os.environ.get('TTS_CACHE_DIR', '/app/cache')
MODELS_DIR = os.environ.get('MODELS_DIR', '/app/models')
# Models that are part of the image, used if MODELS_DIR does not contain them
BUNDLED_MODELS_DIR = os.environ.get('BUNDLED_MODELS_DIR', '/opt/piper-models')
TTS_QUALITY = os.environ.get('TTS_QUALITY', 'high')  # 'medium' or 'high'
LIVE_QUALITY = 'medium'  # Fast enough to create it while somebody is waiting
SENTENCE_PAUSE = 0.35  # Seconds of silence between two sentences
MP3_BITRATE = 64  # kbit/s, mono
# Part of the cache key. Increase it if the same text has to sound different.
AUDIO_VERSION = 2
CACHE_SUFFIXES = ('.mp3', '.json', '.wav')  # Older versions stored WAV files

# Voice cache
voice_cache = {}
voice_cache_lock = threading.Lock()

# One synthesis per quality at a time. Otherwise a group that opens the same
# slide together would create the same audio many times in parallel.
synthesis_locks = {'medium': threading.Lock(), 'high': threading.Lock()}

# Number of listeners that are waiting for audio right now
live_requests = 0
live_condition = threading.Condition()

# Texts that are prepared in the background
pregenerate_queue = queue.Queue()
pregenerate_pending = set()
pregenerate_lock = threading.Lock()
pregenerate_worker = None

# Model download status
model_download_lock = threading.Lock()
model_download_status = {'in_progress': False, 'completed': False, 'error': None}

# Ensure cache and models directories exist
os.makedirs(CACHE_DIR, exist_ok=True)
os.makedirs(MODELS_DIR, exist_ok=True)

def get_model_path(quality='medium'):
    """Get the model path for the specified quality"""
    model_name = f'de_DE-thorsten-{quality}.onnx'
    for directory in (MODELS_DIR, BUNDLED_MODELS_DIR):
        path = os.path.join(directory, model_name)
        if os.path.exists(path) and os.path.exists(path + '.json'):
            return path
    return os.path.join(MODELS_DIR, model_name)

def download_model(quality='medium'):
    """
    Download Piper voice model using the official piper download tool
    Returns True if successful, False otherwise
    """
    model_name = f'de_DE-thorsten-{quality}'

    try:
        print(f"Downloading {quality} quality model using piper_tts.download_voices...")

        download_voice(model_name, Path(MODELS_DIR))

        print(f"Successfully downloaded {model_name}")
        return True

    except Exception as e:
        print(f"Error downloading {quality} model: {e}")
        import traceback
        traceback.print_exc()
        return False

def ensure_models_available():
    """
    Ensure that required models are available.
    Downloads them if they don't exist and haven't been downloaded yet.
    """
    global model_download_status

    with model_download_lock:
        # Check if models already exist
        medium_model = get_model_path('medium')
        high_model = get_model_path('high')

        medium_exists = os.path.exists(medium_model) and os.path.exists(medium_model + '.json')
        high_exists = os.path.exists(high_model) and os.path.exists(high_model + '.json')

        if medium_exists and high_exists:
            model_download_status['completed'] = True
            return True

        # Check if download already in progress or completed
        if model_download_status['in_progress'] or model_download_status['completed']:
            return model_download_status['completed']

        # Mark download as in progress
        model_download_status['in_progress'] = True

        try:
            # Try to download missing models
            success = True

            if not medium_exists:
                print("Medium quality model not found, attempting download...")
                if not download_model('medium'):
                    success = False
                    model_download_status['error'] = "Failed to download medium quality model"

            if not high_exists:
                print("High quality model not found, attempting download...")
                if not download_model('high'):
                    # High model is optional, just warn
                    print("Warning: Could not download high quality model, but continuing...")

            model_download_status['completed'] = success
            model_download_status['in_progress'] = False

            return success

        except Exception as e:
            print(f"Error ensuring models available: {e}")
            model_download_status['error'] = str(e)
            model_download_status['in_progress'] = False
            return False

def get_thread_count(cpu_max_file='/sys/fs/cgroup/cpu.max'):
    """
    Number of CPUs the container may use. ONNX Runtime would start one thread per
    CPU of the host, which is several times slower if the container is limited.
    """
    available = os.cpu_count() or 1
    try:
        quota, period = Path(cpu_max_file).read_text().split()
        return min(available, max(1, math.ceil(int(quota) / int(period))))
    except (OSError, ValueError):
        return available  # No limit ("max") or no cgroup v2

def load_voice(model_path):
    """Load a Piper voice that does not use more threads than CPUs are available"""
    voice = PiperVoice.load(model_path)
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = get_thread_count()
    options.inter_op_num_threads = 1
    # PiperVoice.load has no parameter for the session options
    voice.session = onnxruntime.InferenceSession(
        str(model_path), sess_options=options, providers=['CPUExecutionProvider'])
    return voice

def get_voice(quality='medium'):
    """
    Get a loaded Piper voice model, using cache if available
    """
    with voice_cache_lock:
        if quality in voice_cache:
            return voice_cache[quality]

        model_path = get_model_path(quality)
        if not os.path.exists(model_path):
            return None

        try:
            print(f"Loading voice model: {model_path}")
            voice = load_voice(model_path)
            voice_cache[quality] = voice
            return voice
        except Exception as e:
            print(f"Error loading voice model {quality}: {e}")
            return None

def check_piper_installation():
    """Check if Piper is installed and models are available"""
    try:
        # Check if models exist or can be downloaded
        medium_model = get_model_path('medium')
        medium_config = medium_model + '.json'

        # Check if medium model exists (minimum requirement)
        models_exist = os.path.exists(medium_model) and os.path.exists(medium_config)

        return models_exist
    except Exception as e:
        print(f"Error checking Piper installation: {e}")
        return False

def get_cache_filename(sentences, quality):
    """
    Generate cache filename based on the spoken sentences and the quality
    Note: MD5 is used for non-cryptographic purposes (cache key generation only)
    """
    cache_key = '\n'.join([str(AUDIO_VERSION), quality, *sentences])
    hash_obj = hashlib.md5(cache_key.encode('utf-8'))
    return os.path.join(CACHE_DIR, f"{hash_obj.hexdigest()}.mp3")

def get_cached_audio(sentences, quality):
    """Return the cache file if it exists and is not empty"""
    cache_file = get_cache_filename(sentences, quality)
    if os.path.exists(cache_file) and os.path.getsize(cache_file) > 0:
        return cache_file
    return None

@contextmanager
def listener_waiting():
    """Background work pauses as long as a listener is waiting"""
    global live_requests
    with live_condition:
        live_requests += 1
    try:
        yield
    finally:
        with live_condition:
            live_requests -= 1
            live_condition.notify_all()

def let_listeners_go_first():
    with live_condition:
        live_condition.wait_for(lambda: live_requests == 0)

def encode_mp3(voice, sentences, before_sentence=None):
    """
    Synthesize the sentences one after another.
    Returns one MP3 and the start and end of each sentence in seconds.
    """
    sample_rate = voice.config.sample_rate
    pause = b'\x00\x00' * int(sample_rate * SENTENCE_PAUSE)
    parts = []
    for sentence in sentences:
        if before_sentence:
            before_sentence()
        buffer = io.BytesIO()
        with wave.open(buffer, 'wb') as wav_file:
            voice.synthesize_wav(sentence, wav_file)
        buffer.seek(0)
        with wave.open(buffer, 'rb') as wav_file:
            parts.append(wav_file.readframes(wav_file.getnframes()))

    encoder = lameenc.Encoder()
    encoder.set_bit_rate(MP3_BITRATE)
    encoder.set_in_sample_rate(sample_rate)
    encoder.set_channels(1)
    encoder.set_quality(2)
    encoder.silence()
    audio = bytes(encoder.encode(pause.join(parts)) + encoder.flush())

    times = []
    position = 0
    for part in parts:
        end = position + len(part)
        times.append([round(position / 2 / sample_rate, 2), round(end / 2 / sample_rate, 2)])
        position = end + len(pause)
    return audio, times

def write_audio(voice, sentences, cache_file, before_sentence=None):
    """
    Synthesize sentences into cache_file.
    Writes to a temporary file first, so that a failed synthesis never leaves
    a broken file behind that would be served from the cache later.
    """
    audio, times = encode_mp3(voice, sentences, before_sentence)
    # The audio comes last: if it exists, its times exist as well
    replace_file(times_filename(cache_file), json.dumps(times).encode())
    replace_file(cache_file, audio)

def times_filename(cache_file):
    return os.path.splitext(cache_file)[0] + '.json'

def replace_file(filename, content):
    fd, temp_file = tempfile.mkstemp(suffix='.tmp', dir=CACHE_DIR)
    try:
        with os.fdopen(fd, 'wb') as file:
            file.write(content)
        os.replace(temp_file, filename)
    except BaseException:
        os.unlink(temp_file)
        raise

def create_audio(sentences, quality, background=False):
    """
    Return the audio file for the sentences, create it if necessary.
    Falls back to medium quality if the high quality model is not available.
    """
    with synthesis_locks[quality]:
        # Another request may have created it while this one was waiting
        cache_file = get_cached_audio(sentences, quality)
        if cache_file:
            return cache_file

        voice = get_voice(quality)
        if voice is not None:
            cache_file = get_cache_filename(sentences, quality)
            # Never pause while holding the lock that listeners need themselves
            pause = let_listeners_go_first if background and quality != LIVE_QUALITY else None
            write_audio(voice, sentences, cache_file, pause)
            return cache_file

    if quality == 'high':
        print("High quality model not available, falling back to medium")
        return create_audio(sentences, 'medium', background)
    raise RuntimeError(f'Modell konnte nicht geladen werden: {quality}')

def run_pregeneration():
    """Create the queued audio files one after another"""
    while True:
        sentences = pregenerate_queue.get()
        try:
            if ensure_models_available():
                create_audio(sentences, TTS_QUALITY, background=True)
        except Exception as e:
            print(f"Error preparing audio: {e}")
        finally:
            with pregenerate_lock:
                pregenerate_pending.discard(sentences)
            pregenerate_queue.task_done()

def enqueue_pregeneration(sentences):
    """Prepare the audio in the background. Returns False if there is nothing to do."""
    global pregenerate_worker
    sentences = tuple(sentences)
    if not sentences or get_cached_audio(sentences, TTS_QUALITY):
        return False
    with pregenerate_lock:
        if sentences in pregenerate_pending:
            return False
        pregenerate_pending.add(sentences)
        pregenerate_queue.put(sentences)
        if pregenerate_worker is None:
            pregenerate_worker = threading.Thread(target=run_pregeneration, daemon=True)
            pregenerate_worker.start()
    return True

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    piper_installed = check_piper_installation()
    return jsonify({
        'status': 'ok' if piper_installed else 'degraded',
        'engine': 'piper',
        'qualitaet': TTS_QUALITY,
        'piper_installiert': piper_installed,
        'sprache': 'de',
        'stimme': 'thorsten'
    })

class InvalidRequest(ValueError):
    """The message is returned with status 400"""

@app.errorhandler(InvalidRequest)
def handle_invalid_request(error):
    return jsonify({'error': str(error)}), 400

def read_request(*fields):
    """Return the given fields and the dictionary of a JSON request"""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise InvalidRequest('JSON-Objekt erwartet')
    for name, kind in fields:
        if not isinstance(data.get(name), kind):
            raise InvalidRequest(f'Erforderliches Feld fehlt: {name}')
    dictionary = data.get('dictionary') or {}
    if not isinstance(dictionary, dict) or not all(isinstance(s, str) for s in dictionary.values()):
        raise InvalidRequest('Ungültiges Wörterbuch')
    return data, dictionary

def read_texts():
    data, dictionary = read_request(('texts', list))
    if not all(isinstance(text, str) for text in data['texts']):
        raise InvalidRequest('Erforderliches Feld fehlt: texts')
    return [split_sentences(text, dictionary) for text in data['texts']]

def send_audio(cache_file):
    response = send_file(cache_file, mimetype='audio/mpeg')
    response.headers['X-Audio-Id'] = Path(cache_file).stem
    return response

@app.route('/synthesize', methods=['POST'])
def synthesize():
    """
    Synthesize speech from text

    Request JSON:
    {
        "text": "Text to synthesize",
        "quality": "high",    (optional: "medium" or "high", default from env)
        "live": true,         (optional: somebody is waiting. If the audio is not
                               prepared yet, answer with medium quality and
                               prepare the requested quality in the background)
        "dictionary": {}      (optional: additional pronunciations)
    }

    Returns: MP3 audio file, the header X-Audio-Id is needed for /cues
    """
    data, dictionary = read_request(('text', str))
    sentences = split_sentences(data['text'], dictionary)
    quality = data.get('quality', TTS_QUALITY)
    if quality not in synthesis_locks:
        quality = 'medium'
    if not sentences:
        raise InvalidRequest('Text darf nicht leer sein')

    cache_file = get_cached_audio(sentences, quality)
    if cache_file:
        return send_audio(cache_file)

    # Ensure models are available before processing
    if not ensure_models_available():
        return jsonify({
            'error': 'TTS-Modelle nicht verfügbar',
            'download_error': model_download_status.get('error')
        }), 503

    try:
        if data.get('live') and quality != LIVE_QUALITY:
            with listener_waiting():
                enqueue_pregeneration(sentences)
                return send_audio(create_audio(sentences, LIVE_QUALITY))
        return send_audio(create_audio(sentences, quality))
    except Exception as e:
        print(f"Error generating speech: {e}")
        return jsonify({'error': f'Sprachsynthese fehlgeschlagen: {str(e)}'}), 500

@app.route('/cues', methods=['POST'])
def cues():
    """
    Get the subtitles of an audio file

    Request JSON: { "text": "...", "audioId": "value of X-Audio-Id", "dictionary": {} }
    Returns: { "cues": [{ "text": "as written", "start": 0.0, "end": 1.5 }] }
    """
    data, dictionary = read_request(('text', str), ('audioId', str))
    sentences = read_sentences(data['text'], dictionary)
    spoken = [sentence for _, sentence in sentences]
    # Only files that belong to this text
    for quality in synthesis_locks:
        cache_file = get_cache_filename(spoken, quality)
        if Path(cache_file).stem == data['audioId'] and os.path.exists(times_filename(cache_file)):
            times = json.loads(Path(times_filename(cache_file)).read_text())
            return jsonify({'cues': [
                {'text': written, 'start': start, 'end': end}
                for (written, _), (start, end) in zip(sentences, times)
            ]})
    return jsonify({'cues': []})

@app.route('/pregenerate', methods=['POST'])
def pregenerate():
    """Prepare audio in the background. Request JSON: { "texts": [...], "dictionary": {} }"""
    return jsonify({'eingereiht': sum(enqueue_pregeneration(s) for s in read_texts())}), 202

@app.route('/status', methods=['POST'])
def status():
    """Count how many texts are prepared. Request JSON: { "texts": [...], "dictionary": {} }"""
    texts = [sentences for sentences in read_texts() if sentences]
    ready = sum(get_cached_audio(sentences, TTS_QUALITY) is not None for sentences in texts)
    return jsonify({'total': len(texts), 'ready': ready})

@app.route('/dictionary', methods=['GET'])
def dictionary():
    """Get the built-in pronunciations"""
    return jsonify(DEFAULT_DICTIONARY)

@app.route('/cache/stats', methods=['GET'])
def cache_stats():
    """Get cache statistics"""
    try:
        cache_files = [f for f in os.listdir(CACHE_DIR) if f.endswith(CACHE_SUFFIXES)]
        total_size = sum(os.path.getsize(os.path.join(CACHE_DIR, f)) for f in cache_files)

        return jsonify({
            'cache_verzeichnis': CACHE_DIR,
            'anzahl_dateien': len(cache_files),
            'in_vorbereitung': len(pregenerate_pending),
            'groesse_bytes': total_size,
            'groesse_mb': round(total_size / (1024 * 1024), 2),
            'cache_aktiviert': True
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/cache/clear', methods=['POST'])
def clear_cache():
    """Clear all cached audio files"""
    try:
        cache_files = [f for f in os.listdir(CACHE_DIR) if f.endswith(CACHE_SUFFIXES)]
        deleted_count = 0

        for filename in cache_files:
            try:
                os.remove(os.path.join(CACHE_DIR, filename))
                deleted_count += 1
            except Exception as e:
                print(f"Error deleting {filename}: {e}")

        return jsonify({
            'status': 'erfolg',
            'geloeschte_dateien': deleted_count,
            'nachricht': f'{deleted_count} gecachte Audiodateien gelöscht'
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500

if __name__ == '__main__':
    print("Starting Piper TTS Service...")
    print(f"Models directory: {MODELS_DIR}")
    print(f"Cache directory: {CACHE_DIR}")
    print(f"Default quality: {TTS_QUALITY}")

    # Check if piper-tts is installed
    try:
        import piper_tts
        try:
            from importlib.metadata import version
            piper_version = version('piper-tts')
            print(f"✓ Piper TTS package is installed (version: {piper_version})")
        except Exception:
            print("✓ Piper TTS package is installed")
    except ImportError:
        print("⚠ ERROR: piper-tts package is not installed!")
        print("  Please install with: pip install piper-tts")
        exit(1)

    # Try to ensure models are available on startup
    print("\nChecking for Piper TTS models...")
    if ensure_models_available():
        print("✓ Piper TTS models are available")
    else:
        print("⚠ WARNING: Piper TTS models could not be downloaded automatically.")
        print("  Models will be downloaded on first request if internet access is available.")
        print("  Or download models manually using:")
        print("  python3 -m piper_tts.download_voices --download-dir /app/models de_DE-thorsten-medium")
        print("\n  Service will attempt to download models on first request.")

    # Start Flask server
    print("\nStarting Flask server...")
    port = int(os.environ.get('PORT', 5000))
    app.run(host='0.0.0.0', port=port, debug=False)
