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

# The space after "." "!" "?" ends a sentence, but not after an ordinal number ("3. Dezember")
SENTENCE_END = re.compile(r'(?<=[.!?…])(?<!\b\d\.)(?<!\b\d\d\.)["“”»«)]*\s+')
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
            entries = json.load(file)
        return [
            (re.compile(r'(?<![\w-])' + re.escape(word) + r'(?![\w])'), str(spoken))
            for word, spoken in sorted(entries.items(), key=lambda item: -len(item[0]))
        ]
    except (OSError, ValueError, AttributeError) as error:
        print(f"Pronunciation dictionary could not be loaded: {error}")
        return []


_DICTIONARY = load_dictionary()


def _resolve_abbreviations(line):
    line = re.sub(r'(?<=\d)\s?min\b(?!\.\s+[A-ZÄÖÜ]|\.$)\.?', ' Minuten', line)
    line = re.sub(r'(?<=\d)\s?min\.', ' Minuten.', line)
    for pattern, spoken, can_end_sentence in _ABBREVIATIONS:
        def replace(match):
            rest = line[match.end():]
            if can_end_sentence and re.match(r'\s*$|\s+[A-ZÄÖÜ]', rest):
                return spoken + '.'
            return spoken
        line = pattern.sub(replace, line)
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


def split_sentences(text, dictionary=None):
    """
    Return the sentences of the text as they should be spoken.
    Every line ends a sentence, unless the next one continues it in lower case.
    """
    text = re.sub(r'([^\s.!?:;])[ \t]*\r?\n[ \t]*(?=[a-zäöüß])', r'\1 ', text)
    entries = _DICTIONARY if dictionary is None else dictionary
    sentences = []
    for line in re.split(r'[\r\n\v]+', text):
        line = re.sub(r'\s+', ' ', line)
        line = re.sub(r'^\s*[•▪■●◦‣·*–—-]+\s+', '', line).strip()
        line = _resolve_abbreviations(line)
        for pattern, spoken in entries:
            line = pattern.sub(lambda match: spoken, line)
        for sentence in SENTENCE_END.split(line):
            sentence = sentence.strip()
            if not re.search(r'\w', sentence):
                continue
            # Without punctuation the voice does not lower at the end
            if re.search(r'\w["“”»«)]*$', sentence):
                sentence += '.'
            sentences.extend(_split_long_sentence(sentence))
    return sentences
