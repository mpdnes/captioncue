"""Every setting the server takes from its environment, and the folders it reads.

All the names start with CAPTIONIST_. They come from the process environment (on the server:
the service unit and /etc/typewell-reader/env) or, on your own computer, from the .env file
beside captionist_games.py, where the process environment wins. .env.example lists them.

Each setting is a function, read when it is asked for, so that .env (loaded by app.main) and
tests that change os.environ both take effect."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent      # the folder holding captionist_games.py
WEB = ROOT / 'web'                                  # the pages and their scripts
PREFIX = 'CAPTIONIST_'


def load():
    """Read .env into the environment, without replacing what is already set."""
    from dotenv import load_dotenv
    load_dotenv(ROOT / '.env', override=False)


def value(name, default=''):
    return os.environ.get(PREFIX + name) or default


def folder(name, default):
    return Path(value(name) or default)


# Speech. A TTS_BASE_URL selects the OpenAI-style provider; otherwise Deepgram is used.
def deepgram_api_key():
    return value('DEEPGRAM_API_KEY')


def tts_base_url():
    return value('TTS_BASE_URL').rstrip('/')


def tts_api_key():
    return value('TTS_API_KEY')


def tts_model():
    return value('TTS_MODEL', 'phonon:latest')


def tts_voices():
    """The voices the pages offer, first is the default; empty means the provider's own list."""
    return [name.strip() for name in value('TTS_VOICES').split(',') if name.strip()]


# AI for the reader (class_ai): notes and questions. Unset AI_* names use the TTS_* server and key.
def ai_base_url():
    return (value('AI_BASE_URL') or tts_base_url()).rstrip('/')


def ai_api_key():
    return value('AI_API_KEY') or tts_api_key()


def ai_model():
    return value('AI_MODEL', 'gemma4:latest')


# Practice material. None of it is in the repository.
def top_words():
    """TypeWell's exported top1000_words.json, for Team Battle's boards."""
    return folder('TOP_WORDS', ROOT / 'data' / 'top1000_words.json')


def sentences_dir():
    """Transcripts (.docx, .txt) or files of sentences that Speed Drills and Team Battle draw from."""
    return folder('SENTENCES_DIR', ROOT / 'data' / 'transcripts')


def ratings_file():
    """Where players' good/bad ratings of practice sentences are kept."""
    return folder('RATINGS_FILE', ROOT / 'sentence_ratings.json')


def reader_prefs_file():
    """Where each login's reader settings are kept (a folder the server can write)."""
    return folder('READER_PREFS_FILE', ROOT / 'reader_prefs.json')


def notes_dir():
    """Where a copy of each class's AI notes is kept, or None (the default) to keep none."""
    return Path(value('NOTES_DIR')) if value('NOTES_DIR') else None


def math_dir():
    """Course transcript folders that Math Practice mines for equations."""
    return folder('MATH_DIR', ROOT / 'data' / 'transcripts')


def captionist_logins():
    """Logins that may open the captionist page and answer students' chat (comma-separated)."""
    return {name.strip() for name in value('CAPTIONIST_LOGINS').split(',') if name.strip()}


def lead_logins():
    """Team leads (comma-separated): they see every captionist's progress and rate the rubric
    criteria the evaluator can't measure. A stand-in for Keycloak roles (see people)."""
    return {name.strip() for name in value('LEAD_LOGINS').split(',') if name.strip()}


def benchmark_logins():
    """Designated staff (comma-separated) whose Turbo use in the evaluator is the benchmark others
    are compared with: their abbreviation rate, and the words they abbreviate."""
    return {name.strip() for name in value('BENCHMARK_LOGINS').split(',') if name.strip()}


# The transcript evaluator (evaluation). Unset EVAL_* names use the AI_* ones above.
def eval_base_url():
    return (value('EVAL_BASE_URL') or ai_base_url()).rstrip('/')


def eval_api_key():
    return value('EVAL_API_KEY') or ai_api_key()


def eval_model():
    """The strongest Qwen on RIT's GenAI server as of 2026-12 (there is no Qwen 4 there)."""
    return value('EVAL_MODEL', 'qwen3.8:27b')


def eval_parallel():
    """How many parts of a transcript are judged at once (the GenAI server is shared)."""
    try:
        return max(1, min(4, int(value('EVAL_PARALLEL', '2'))))
    except ValueError:
        return 2


def eval_dir():
    """Where each login's evaluations and team-lead ratings are kept (a folder the server can write)."""
    return folder('EVAL_DIR', ROOT / 'evaluations')


def eval_keep_text():
    """Keep the transcript and what was typed with each evaluation, for the side-by-side review.
    0 keeps only the scores and feedback once an evaluation is done."""
    return value('EVAL_KEEP_TEXT', '1') != '0'


def eval_library_dir():
    """Transcripts (.docx, .txt) to offer on the evaluator page; a sub-folder's name is the subject."""
    return folder('EVAL_LIBRARY_DIR', ROOT / 'data' / 'evaluator')


# TypeWell reader links.
def ca_bundle():
    """A CA file for curl when the system's own does not verify TypeWell's certificate; empty for the default."""
    return value('CA_BUNDLE')


def fake_reader():
    """Accept typed-by-hand 'fake:' reader links, for testing. Never on a shared server."""
    return value('FAKE_READER') == '1'
