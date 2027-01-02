"""
Prepares written German text for speech output.

Resolves abbreviations, applies the pronunciation dictionary and splits the
text into sentences.
"""
import json
import os
import re
from pathlib import Path

DICTIONARY_FILE = os.environ.get(
    'PRONUNCIATION_FILE', str(Path(__file__).with_name('aussprache.json')))

# Written with flexible spacing: "z.B.", "z. B." and "z.\u00a0B." are the same
ABBREVIATIONS = {
    'z. B.': 'zum Beispiel',
    'd. h.': 'das heißt',
    'u. a.': 'unter anderem',
    'o. ä.': 'oder ähnliches',
    'u. ä.': 'und ähnliches',
    'i. d. R.': 'in der Regel',
    'u. U.': 'unter Umständen',
    'z. T.': 'zum Teil',
    'v. a.': 'vor allem',
    's. o.': 'siehe oben',
    's. u.': 'siehe unten',
    'o. g.': 'oben genannte',
    'bzw.': 'beziehungsweise',
    'ca.': 'circa',
    'evtl.': 'eventuell',
    'ggf.': 'gegebenenfalls',
    'gem.': 'gemäß',
    'inkl.': 'inklusive',
    'max.': 'maximal',
    'min.': 'mindestens',
    'mind.': 'mindestens',
    'sog.': 'sogenannte',
    'vgl.': 'vergleiche',
    'zzgl.': 'zuzüglich',
    'usw.': 'und so weiter',
    'etc.': 'et cetera',
    'Abs.': 'Absatz',
    'Abb.': 'Abbildung',
    'Nr.': 'Nummer',
    'Dr.': 'Doktor',
    'Str.': 'Straße',
    'Tel.': 'Telefon',
}
# These can end a sentence, then their dot is also the full stop
SENTENCE_ENDING = {'usw.', 'etc.', 'o. ä.', 'u. ä.', 's. o.', 's. u.'}

# Replaced words are represented by one private character each, so that their dots
# are not taken for the end of a sentence. END marks replacements that end one.
FIRST_PLACEHOLDER = 0xE000
MAX_PLACEHOLDERS = 0x1800
END = '\uF8FF'
PLACEHOLDER = re.compile('[\uE000-\uF7FF]')

# The space after "." "!" "?" ends a sentence, but not after an ordinal number ("3. Dezember")
SENTENCE_END = re.compile(
    r'(?<=[.!?…' + END + r'])(?<!\b\d\.)(?<!\b\d\d\.)(["“”»«)]*)\s+')
MAX_SENTENCE_LENGTH = 400


def _abbreviation_pattern(abbreviation):
    parts = [re.escape(part) for part in abbreviation.split(' ')]
    return re.compile(r'(?<!\w)' + r'\s?'.join(parts) + r'(?!\w)')


_ABBREVIATIONS = [
    (_abbreviation_pattern(abbreviation), spoken, abbreviation in SENTENCE_ENDING)
    for abbreviation, spoken in sorted(ABBREVIATIONS.items(), key=lambda item: -len(item[0]))
]


def load_dictionary(filename=DICTIONARY_FILE):
    """Load the pronunciation dictionary. A broken file must not stop the speech output."""
    try:
        with open(filename, encoding='utf-8') as file:
            return {str(word): str(spoken) for word, spoken in json.load(file).items()}
    except (OSError, ValueError, AttributeError) as error:
        print(f"Pronunciation dictionary could not be loaded: {error}")
        return {}


DEFAULT_DICTIONARY = load_dictionary()


class _Replacements:
    """Replaces words by placeholders and resolves them as written or as spoken"""

    def __init__(self):
        self.entries = []

    def add(self, written, spoken, ends_sentence=False):
        if len(self.entries) >= MAX_PLACEHOLDERS:
            return written
        self.entries.append((written, spoken))
        return chr(FIRST_PLACEHOLDER + len(self.entries) - 1) + (END if ends_sentence else '')

    def resolve(self, text, index):
        text = PLACEHOLDER.sub(
            lambda match: self.entries[ord(match.group()) - FIRST_PLACEHOLDER][index], text)
        return text.replace(END, '')


def _replace_words(line, replacements, dictionary):
    def ends_sentence(match):
        return re.match(r'\s*$|\s+[A-ZÄÖÜ]', line[match.end():]) is not None

    def minutes(match):
        ended = match.group().endswith('.') and ends_sentence(match)
        return ' ' + replacements.add(match.group().strip(), 'Minuten' + ('.' if ended else ''), ended)

    line = re.sub(r'(?<=\d)\s?min\b\.?', minutes, line)
    for pattern, spoken, can_end_sentence in _ABBREVIATIONS:
        def replace(match):
            ended = can_end_sentence and ends_sentence(match)
            return replacements.add(match.group(), spoken + ('.' if ended else ''), ended)
        line = pattern.sub(replace, line)
    for word, spoken in sorted(dictionary.items(), key=lambda item: -len(item[0])):
        if word:
            pattern = re.compile(r'(?<![\w-])' + re.escape(word) + r'(?!\w)')
            line = pattern.sub(lambda match: replacements.add(match.group(), spoken), line)
    return line


def _split_long_sentence(sentence):
    """Very long sentences are split at a comma or semicolon, without losing text"""
    parts = []
    while len(sentence) > MAX_SENTENCE_LENGTH:
        position = max(sentence.rfind(mark, 0, MAX_SENTENCE_LENGTH) for mark in (', ', '; '))
        if position <= 0:
            break
        parts.append(sentence[:position + 1])
        sentence = sentence[position + 1:].strip()
    return [*parts, sentence]


def _split_line(line):
    """Split after each sentence, closing quotation marks stay with their sentence"""
    start = 0
    for match in SENTENCE_END.finditer(line):
        yield line[start:match.end(1)]
        start = match.end()
    yield line[start:]


def read_sentences(text, dictionary=None):
    """
    Return the sentences of the text as pairs: (as written, as spoken).
    Every line ends a sentence, unless the next one continues it in lower case.
    The given dictionary extends the built-in one.
    """
    words = {**DEFAULT_DICTIONARY, **(dictionary or {})}
    replacements = _Replacements()
    sentences = []
    text = re.sub('[\uE000-\uF8FF]', '', text)
    text = re.sub(r'([^\s.!?:;])[ \t]*\r?\n[ \t]*(?=[a-zäöüß])', r'\1 ', text)
    for line in re.split(r'[\r\n\v]+', text):
        line = re.sub(r'\s+', ' ', line)
        line = re.sub(r'^\s*[•▪■●◦‣·*–—-]+\s+', '', line).strip()
        line = _replace_words(line, replacements, words)
        for sentence in _split_line(line):
            for part in _split_long_sentence(sentence.strip()):
                written = replacements.resolve(part, 0).strip()
                spoken = replacements.resolve(part, 1).strip()
                if not re.search(r'\w', spoken):
                    continue
                # Without punctuation the voice does not lower at the end
                if re.search(r'\w["“”»«)]*$', spoken):
                    spoken += '.'
                sentences.append((written, spoken))
    return sentences


def split_sentences(text, dictionary=None):
    """Return the sentences of the text as they should be spoken"""
    return [spoken for _, spoken in read_sentences(text, dictionary)]
