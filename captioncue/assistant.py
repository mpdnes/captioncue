"""Per-request chat providers for the standalone reader. Never use campus credentials."""
import json
import os
import re
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from captionist import class_ai as ai


PROVIDERS = {
    'OpenAI': ('https://api.openai.com/v1', 'gpt-4.1-mini'),
    'Google Gemini': ('https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-helium'),
    'Anthropic Claude': ('https://api.anthropic.com/v1', 'claude-haiku-4-5'),
    'OpenRouter': ('https://openrouter.ai/api/v1', 'openai/gpt-4.1-mini'),
    'Ollama Cloud': ('https://ollama.com/api', 'gpt-oss:20b'),
    'Ollama local': ('http://127.0.0.1:11434/v1', 'llama3.2'),
}


def providers():
    choices = PROVIDERS.copy()
    base = os.getenv('CAPTIONCUE_AI_BASE_URL', '').strip().rstrip('/')
    if base:
        url = urlsplit(base)
        if (url.hostname and not (url.username or url.query or url.fragment)
                and (url.scheme == 'https' or (url.scheme == 'http' and url.hostname in ('127.0.0.1', 'localhost')))):
            choices['Custom'] = (base, os.getenv('CAPTIONCUE_AI_MODEL', ''))
    return choices


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def client(data):
    provider = data.get('provider')
    key, model = data.get('key', ''), data.get('model')
    if not isinstance(provider, str) or provider not in providers():
        raise ValueError('Choose an AI provider.')
    if not isinstance(model, str) or not 0 < len(model.strip()) <= 160:
        raise ValueError('Enter a model name.')
    if provider == 'Ollama local':
        key = ''
    elif not isinstance(key, str) or not re.fullmatch(r'[!-~]{1,4096}', key):
        raise ValueError('Enter an API key for this provider.')
    base = providers()[provider][0]

    def complete(messages, max_tokens, json_mode=False, timeout=90):
        body = {'model': model.strip(), 'messages': messages}
        body['max_completion_tokens' if provider == 'OpenAI' else 'max_tokens'] = max_tokens * 2
        if json_mode and provider in ('OpenAI', 'Google Gemini', 'Ollama local'):
            body['response_format'] = {'type': 'json_object'}
        headers = {'Content-Type': 'application/json'}
        if key:
            headers['Authorization'] = 'Bearer ' + key
        hosted_ollama = provider == 'Ollama Cloud'
        if hosted_ollama:
            body = {'model': model.strip(), 'messages': messages, 'stream': False}
        url = base + ('/chat' if hosted_ollama else '/chat/completions')
        request = Request(url, data=json.dumps(body).encode(), headers=headers)
        try:
            with build_opener(NoRedirect()).open(request, timeout=timeout) as response:
                result = json.loads(response.read(ai.MAX_REPLY_BYTES))
            choice = result if hosted_ollama else result['choices'][0]
            text = choice['message']['content']
            text = re.sub(r'<think>.*?</think>', '', text, flags=re.S).strip()
            if not text:
                raise ValueError()
            return text
        except HTTPError as error:
            reason = {401: 'Check your API key.', 403: 'Check your key and model access.',
                      429: 'Check your quota or try later.'}.get(error.code, 'Check the model and provider.')
            raise ai.AIError(f'{provider} refused this request ({error.code}). {reason}') from None
        except (OSError, TimeoutError):
            raise ai.AIError(f'Could not reach {provider}. Check your connection or local server.') from None
        except (KeyError, TypeError, ValueError, IndexError):
            raise ai.AIError('The provider returned an unreadable response. Try another model.') from None
    return complete


def respond(action, data):
    complete = client(data)
    lines = data.get('lines')
    if not isinstance(lines, list) or not lines or len(lines) > 30000:
        raise ValueError('Add captions first or try a shorter transcript.')
    paragraphs = []
    for line in lines:
        if (not isinstance(line, dict) or not isinstance(line.get('text'), str)
                or not isinstance(line.get('time'), int) or not 0 <= line['time'] < 4102444800):
            raise ValueError('Invalid caption data.')
        paragraphs.append(line)
    if action == 'ask':
        session = SimpleNamespace(class_text=lambda: (paragraphs, []))
        history = data.get('history', [])
        if not isinstance(history, list):
            raise ValueError('Invalid question history.')
        answer = ai.ask(session, data.get('question'), history, chat_fn=complete)
        return {'answer': ai.tidy_math(answer)}
    first = data.get('first', 0)
    if not isinstance(first, int) or not 0 <= first < len(lines):
        raise ValueError('No new captions to process.')
    previous = ai.clean_notes(data.get('previous'), len(lines))
    return ai.update_notes(previous, paragraphs, [], first, chat_fn=complete)
