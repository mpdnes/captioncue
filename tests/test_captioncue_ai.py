import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from captioncue import assistant


def response(content, native=False):
    reply = {'message': {'content': content}}
    return io.BytesIO(json.dumps(reply if native else {'choices': [reply]}).encode())


class AssistantTests(unittest.TestCase):
    def setUp(self):
        self.data = dict(provider='OpenAI', key='dummy', model='test',
                         lines=[dict(text='Lab is Friday.', time=1234567890)])

    @patch('captioncue.assistant.build_opener')
    def test_incremental_notes(self, opener):
        call = opener.return_value.open
        call.side_effect = [response('{"announcements":[{"text":"Lab Friday","p":1}]}'),
                            response('{"terms":[{"term":"Acid","definition":"Test","p":2}]}')]
        first = assistant.respond('notes', self.data)
        self.data.update(previous=first, first=1)
        self.data['lines'].append(dict(text='Acid test', time=1234567891))
        second = assistant.respond('notes', self.data)
        self.assertEqual(second['announcements'], first['announcements'])
        self.assertEqual(second['terms'][0]['p'], 2)
        request = call.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(request.get_header('Authorization'), 'Bearer dummy')
        self.assertIn('Lab Friday', body['messages'][1]['content'])
        self.assertEqual(body['response_format'], {'type': 'json_object'})
        self.assertIn('max_completion_tokens', body)

    @patch('captioncue.assistant.build_opener')
    def test_provider_choice_and_history(self, opener):
        call = opener.return_value.open
        for provider, (base, model) in assistant.PROVIDERS.items():
            native = provider == 'Ollama Cloud'
            call.return_value = response('Friday [P1]', native)
            self.data.update(provider=provider, model=model, question='When?',
                             history=[{'role': 'assistant', 'content': 'Lab'}])
            self.assertEqual(assistant.respond('ask', self.data)['answer'], 'Friday [P1]')
            req = call.call_args.args[0]
            self.assertEqual(req.full_url, base + ('/chat' if native else '/chat/completions'))
            body = json.loads(req.data)
            self.assertEqual(body['model'], model)
            self.assertEqual(body['messages'][-2]['content'], 'Lab')
            self.assertEqual(body['messages'][-1]['content'], 'When?')
            self.assertEqual(req.get_header('Authorization'), None if provider == 'Ollama local' else 'Bearer dummy')

    @patch('captioncue.assistant.build_opener')
    def test_credentials_and_errors(self, opener):
        for invalid in ({'key': ''}, {'provider': 'https://unknown.example'}, {'key': 'a\nb'}):
            with self.assertRaises(ValueError):
                assistant.respond('notes', {**self.data, **invalid})
        opener.assert_not_called()
        opener.return_value.open.side_effect = HTTPError('u', 401, 'dummy', {}, None)
        with self.assertRaises(assistant.ai.AIError) as error:
            assistant.respond('notes', self.data)
        self.assertNotIn('dummy', str(error.exception))
        self.assertIn('401', str(error.exception))
