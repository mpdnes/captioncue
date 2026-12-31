import io
import json
import os
import unittest
from unittest.mock import ANY, MagicMock, patch
from urllib.error import HTTPError

import av

from captioncue import jobs, signspeak
from captioncue.__main__ import typewell


class CaptionCueTests(unittest.TestCase):
    @patch.dict(os.environ, SIGNSPEAK_API_KEY='test')
    @patch('captioncue.signspeak.generate')
    def test_replay_converts_444_to_browser_formats_in_memory(self, generate):
        source = io.BytesIO()
        with av.open(source, 'w', format='mp4') as clip:
            stream = clip.add_stream('libx264', rate=40)
            stream.width, stream.height, stream.pix_fmt = 64, 48, 'yuv444p'
            for i in range(6):
                frame = av.VideoFrame(64, 48, 'yuv444p')
                frame.pts = i
                for plane in frame.planes:
                    plane.update(bytes([128 + i]) * plane.buffer_size)
                clip.mux(stream.encode(frame))
            clip.mux(stream.encode())
        generate.return_value = source.getvalue()
        for accept, expected, codec in [('*/*', 'video/mp4', 'h264'), ('video/webm', 'video/webm', 'vp8')]:
            with self.subTest(accept=accept):
                handler = MagicMock()
                handler.client_address = ('127.0.0.1', 1234)
                handler.headers.get_content_type.return_value = 'application/json'
                handler.headers.get.side_effect = {'Accept': accept}.get
                signspeak.replay(handler, {'text': 'Hello'})
                video, mime = handler.send_body.call_args.args
                self.assertEqual(mime, expected)
                with av.open(io.BytesIO(video)) as result:
                    track = result.streams.video[0]
                    self.assertEqual(track.codec_context.name, codec)
                    frames = list(result.decode(track))
                    self.assertEqual(len(frames), 6)
                    self.assertEqual(frames[0].format.name, 'yuv420p')
                    self.assertAlmostEqual(frames[-1].time, 5 / 40, places=3)
        self.assertEqual(generate.call_count, 2)

    @patch.dict(os.environ, SIGNSPEAK_API_KEY='computer-key')
    @patch('captioncue.signspeak.browser_video', return_value=b'clip')
    @patch('captioncue.signspeak.generate')
    def test_signing_key_is_per_request(self, generate, _convert):
        handler = MagicMock()
        handler.client_address = ('127.0.0.1', 1234)
        handler.headers.get_content_type.return_value = 'application/json'
        handler.headers.get.side_effect = {'Idempotency-Key': 'request-id'}.get
        signspeak.replay(handler, {'text': 'Hello', 'key': 'tab-key'})
        generate.assert_called_once_with('Hello', 'tab-key', 'request-id', ANY)
        signspeak.replay(handler, {'text': 'Next'})
        generate.assert_called_with('Next', 'computer-key', 'request-id', ANY)
        for invalid in ('bad\nheader', {}, 42, 'x' * 4097):
            with self.assertRaises(ValueError):
                signspeak.replay(handler, {'text': 'Hello', 'key': invalid})
        self.assertEqual(generate.call_count, 2)

    def test_invalid_media_has_a_useful_error(self):
        with self.assertRaises(signspeak.GenerationError):
            signspeak.browser_video(b'0000ftypisom')

    @patch('captioncue.jobs.time.sleep')
    @patch('captioncue.signspeak.urlopen')
    @patch('captioncue.jobs._client.open')
    def test_only_requested_text_is_sent_and_file_get_has_no_key(self, fetch, download, _sleep):
        video = b'0000ftypisom'
        url = 'https://files.example.test/example.mp4'
        fetch.side_effect = [
            io.BytesIO(b'{"id":"a1","status":"queued"}'),
            io.BytesIO(b'{"id":"a1","status":"in_progress"}'),
            io.BytesIO(json.dumps({'status': 'completed', 'output': {'url': url}}).encode()),
        ]
        download.return_value = io.BytesIO(video)
        self.assertEqual(signspeak.generate('Last sentence.', 'test'), video)
        post = fetch.call_args_list[0].args[0]
        self.assertEqual(post.get_header('Authorization'), 'Bearer test')
        self.assertEqual(json.loads(post.data)['input'], {'text': 'Last sentence.'})
        self.assertEqual(fetch.call_args_list[1].args[0].full_url, jobs.ROOT + '/sign/generations/a1')
        self.assertEqual(download.call_args.args, (url,))

    @patch.dict(os.environ, SIGNSPEAK_API_KEY='')
    @patch('captioncue.signspeak.generate')
    def test_errors_do_not_leak_provider_details(self, generate):
        handler = MagicMock()
        handler.client_address = ('127.0.0.1', 1234)
        handler.headers.get_content_type.return_value = 'application/json'
        for value in [' ', None, 'a' * 501]:
            with self.assertRaises(ValueError):
                signspeak.replay(handler, {'text': value})
        signspeak.replay(handler, {'text': 'Hello'})
        self.assertEqual(handler.send.call_args.args[1], 503)
        generate.assert_not_called()
        os.environ['SIGNSPEAK_API_KEY'] = 'testing'
        generate.side_effect = HTTPError('url', 429, 'private', {}, None)
        signspeak.replay(handler, {'text': 'Hello'})
        self.assertEqual(handler.send.call_args.args[1], 429)
        self.assertNotIn('private', str(handler.send.call_args))
        self.assertFalse(signspeak._active)

    @patch('captionist.web_reader_source.WebReader')
    def test_typewell_isolated_session(self, reader):
        session = typewell('start', {'link': 'east.typewell.com/abcdefgh'})
        reader.return_value.snapshot.return_value = {'runs': [{'text': 'Hi'}, {'text': '!'}],
                                                     'status': 'connected', 'classNumber': 1}
        self.assertEqual(typewell('read', session)['text'], 'Hi!')
        typewell('stop', session)
        reader.return_value.stop.assert_called_once()
        with self.assertRaises(ValueError):
            typewell('read', session)
