import base64
import io
import json
import uuid
from pathlib import Path
from unittest import TestCase
from unittest.mock import MagicMock, patch

from captioncue import jobs, questions, signspeak


def response(**data):
    return io.BytesIO(json.dumps(data).encode())


class JobTests(TestCase):
    def setUp(self):
        self.token = str(uuid.uuid4())
        self.handler = MagicMock()
        self.handler.headers.get.side_effect = {'Idempotency-Key': self.token}.get
        self.handler.headers.get_content_type.return_value = 'application/json'
        self.handler.client_address = ('127.0.0.1', 1234)
        clip = Path(questions.__file__).with_name('question.webm').read_bytes()
        self.data = dict(video=base64.b64encode(clip).decode(), mime='video/webm', key='tab')

    @patch('captioncue.jobs._client.open')
    @patch('captioncue.jobs.time.sleep')
    def test_progress_only_reports_active_stage(self, sleep, fetch):
        stages = []
        def record(_):
            stages.append(jobs.progress(self.token))
        sleep.side_effect = record
        fetch.side_effect = [response(status='queued', id='job'), response(status='in_progress'),
                             TimeoutError()]
        with self.assertRaises(TimeoutError), jobs.tracking(self.token):
            self.assertEqual(jobs.progress(self.token), 'preparing')
            self.assertIsNone(jobs.progress('other'))
            questions.translate('key', self.data, self.token)
        self.assertEqual(stages, ['queued', 'in_progress'])
        self.assertIsNone(jobs.progress(self.token))

    @patch('captioncue.jobs._client.open')
    def test_lost_create_response_replays_identical_video(self, fetch):
        fetch.side_effect = [TimeoutError(), response(status='completed', text='When?')]
        questions.respond(self.handler, self.data, False)
        self.assertEqual(self.handler.send.call_args.args[1], 504)
        questions.respond(self.handler, self.data, False)
        self.handler.send.assert_called_with({'text': 'When?'})
        first, second = (call.args[0] for call in fetch.call_args_list)
        self.assertEqual(first.data, second.data)
        for req in [first, second]:
            self.assertEqual(req.get_header('Idempotency-key'), self.token)

    @patch('captioncue.jobs.time.sleep')
    @patch('captioncue.jobs._client.open')
    def test_poll_failure_resumes_with_get_and_scopes_to_key_and_payload(self, fetch, sleep):
        fetch.side_effect = [response(status='queued', id='test1'), TimeoutError(),
                             response(status='completed', text='When?'),
                             response(status='completed', text='Other account'),
                             response(status='completed', text='Other hint')]
        with self.assertRaises(TimeoutError):
            questions.translate('abc', self.data, self.token)
        self.assertEqual(questions.translate('abc', self.data, self.token), 'When?')
        questions.translate('xyz', self.data, self.token)
        questions.translate('abc', dict(self.data, context='new'), self.token)
        requests = [call.args[0] for call in fetch.call_args_list]
        self.assertEqual([r.get_method() for r in requests], ['POST','GET','GET','POST','POST'])
        self.assertEqual(requests[2].full_url, jobs.ROOT + '/sign/translations/test1')
        self.assertIsNone(requests[2].get_header('Idempotency-key'))

    @patch('captioncue.signspeak.urlopen')
    @patch('captioncue.jobs._client.open')
    def test_download_failure_reuses_completed_generation(self, fetch, download):
        done = dict(status='completed', id='job', output={'url': 'https://media.example/clip'})
        fetch.side_effect = [response(**done), response(**done)]
        download.side_effect = [TimeoutError(), io.BytesIO(b'0000ftypisom')]
        with self.assertRaises(TimeoutError):
            signspeak.generate('Hello', 'tab', self.token)
        signspeak.generate('Hello', 'tab', self.token)
        self.assertEqual(fetch.call_args_list[0].args[0].get_header('Idempotency-key'), self.token)
        self.assertEqual(fetch.call_args.args[0].get_method(), 'GET')

    @patch('captioncue.jobs.time.sleep')
    @patch('captioncue.jobs.time.monotonic', side_effect=[0, 0, 79, 80])
    @patch('captioncue.jobs._client.open')
    def test_deadline_includes_create_and_prevents_late_poll(self, fetch, clock, sleep):
        fetch.return_value = response(status='queued', id='slow')
        with self.assertRaises(TimeoutError):
            signspeak.generate('Hello', 'tab', self.token)
        sleep.assert_called_once_with(1)
        self.assertEqual(fetch.call_count, 1)

    @patch('captioncue.jobs._client.open')
    def test_failed_job_signals_new_attempt(self, fetch):
        fetch.side_effect = [response(status='failed'), response(status='canceled')]
        questions.respond(self.handler, self.data, False)
        self.assertTrue(self.handler.send.call_args.args[0]['terminal'])
        signspeak.replay(self.handler, dict(text='Hello', key='tab'))
        self.assertTrue(self.handler.send.call_args.args[0]['terminal'])
