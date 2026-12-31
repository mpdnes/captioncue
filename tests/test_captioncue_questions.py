import base64
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

from captioncue import jobs, questions


class QuestionTests(unittest.TestCase):
    sample = Path(questions.__file__).parent / 'question.webm'
    clip = base64.b64encode(sample.read_bytes()).decode()

    @patch('captioncue.jobs.time.sleep')
    @patch('captioncue.jobs._client.open')
    def test_iris_hint_and_poll(self, fetch, sleep):
        fetch.side_effect = [
            io.BytesIO(b'{"status":"queued","id":"job1"}'),
            io.BytesIO(b'{"status":"in_progress","id":"job1"}'),
            io.BytesIO(b'{"status":"completed","text":"  When? "}')
        ]
        data = {'context': '  Quiz  ', 'video': self.clip, 'mime': 'video/webm', 'notes': 'private'}
        self.assertEqual(questions.translate('key', data), 'When?')
        req = fetch.call_args_list[0].args[0]
        self.assertEqual(req.full_url, jobs.ROOT + '/sign/translations')
        self.assertEqual(req.get_header('Authorization'), 'Bearer key')
        payload = json.loads(req.data)
        result = base64.b64decode(payload['input'].pop('data'))
        self.assertEqual(payload, {'input': {'mime_type': 'video/webm'}, 'model': 'iris.5.glance', 'hint': 'Quiz'})
        import av
        with av.open(io.BytesIO(result)) as video:
            self.assertGreater(video.duration, 0)
            self.assertEqual(len(video.streams), 1)
            self.assertEqual(video.streams[0].type, 'video')
        self.assertEqual(fetch.call_args.args[0].full_url, req.full_url + '/job1')

    @patch('captioncue.jobs.run')
    def test_optional_hint_and_blank_signing(self, call):
        call.return_value = {'status': 'completed', 'text': ' '}
        with self.assertRaisesRegex(questions.QuestionError, 'No signing'):
            questions.translate('test', {'mime': 'video/mp4', 'video': base64.b64encode(
                self.sample.with_suffix('.mp4').read_bytes()).decode()})
        self.assertNotIn('hint', call.call_args.args[2])

    @patch('captioncue.jobs.run')
    @patch('captioncue.questions._client.open')
    def test_validate_before_upload(self, voice_call, call):
        for overrides in [{'video':'invalid'}, {'mime':'video/mp4'}, {'context':'x'*1501}, {'video':None}]:
            with self.assertRaises(ValueError):
                questions.translate('test', dict({'mime':'video/webm', 'video':self.clip}, **overrides))
        for voice, text in [('bad', 'yes'), ('default-male', ''), ('default-female', 'x'*4097)]:
            with self.assertRaises(ValueError):
                questions.speech('test', {'voice':voice,'text':text})
        call.assert_not_called()
        voice_call.assert_not_called()

    @patch.dict(os.environ, SIGNSPEAK_API_KEY='server')
    @patch('captioncue.questions._client.open')
    def test_voice_only_gets_reviewed_text(self, call):
        handler = MagicMock()
        response = call.return_value.__enter__.return_value
        response.read.return_value = b'mp3'
        response.headers.get_content_type.return_value = 'audio/mpeg'
        data = {'text':'When?', 'context':'private', 'key':'tab', 'voice':'default-female'}
        questions.respond(handler, data, True)
        request = call.call_args.args[0]
        self.assertEqual(request.get_header('Authorization'), 'Bearer tab')
        self.assertEqual(request.full_url, jobs.ROOT + '/audio/speech')
        self.assertEqual(json.loads(request.data), {'model':'tts.1', 'input':'When?', 'voice':'default-female'})
        handler.send_body.assert_called_once_with(b'mp3','audio/mpeg')
        call.side_effect = HTTPError('url', 429, 'sensitive', {}, None)
        questions.respond(handler, data, True)
        self.assertEqual(handler.send.call_args.args[1],429)
        self.assertNotIn('sensitive',str(handler.send.call_args))
