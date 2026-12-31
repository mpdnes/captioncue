# CaptionCue

A personal notebook with optional captions and ASL catch-up. It runs on your computer without an RIT account, game server, or campus AI services.

## Try the sample without installing anything

Open **CaptionCue-demo.html** from the extracted ZIP in a desktop browser. Choose **Try a sample class** and type a note about plants. A simulated announcement arrives after you start writing. Press **Catch up in ASL** beside the new caption count. Replay at 0.75×, then choose **Save highlight**. Close the player and choose **Highlights → Review in ASL**. Use **Play** or **Replay** to revisit the quiz date. After a reload, choose **Play ASL** to load the saved example.

If you cloned the repository, run `python tools/package_captioncue.py` from its root to create the demo HTML and ZIP in `output/`.

Choose **Try a signed question** on the welcome screen to see a recorded question and its previously generated IRIS 5 translation. From the notebook, select the quiz caption and choose **Ask about selection → Try example**. Review or edit the English, then choose **Speak aloud** to hear it. The device voice depends on browser support and may require a network connection.

This demo includes the notebook, reading preferences and bundled Sign-Speak examples. It makes no API requests. For webcam signing, new translations, live sources, math rendering or AI features, start the full app below.

## Start

Use Python 3.10+ and run these commands from the folder containing the captioncue directory.

```sh
python -m pip install "python-dotenv>=1,<2" "av>=16,<19"
python -m captioncue
```

Open http://127.0.0.1:8770. Use that same address and browser profile to reopen saved notebooks. On Windows you can use Start CaptionCue.bat after installing the dependencies. For a different port use `python -m captioncue --port 8771`. Each port has separate browser storage.

To translate new captions, enter a [Sign-Speak v1 inference key](https://docs.sign-speak.com/authentication) during setup or in **Sign-Speak** settings. It stays in tab memory until you clear it or reload. Alternatively, set SIGNSPEAK_API_KEY in a local .env file beside the launcher and restart. A tab key overrides the computer key. Clearing the tab key restores the computer key if one exists. The local server uses the provided key only for the requested translation. Configured keys are checked on the first request.

## First visit

Choose **Take a tour** for an interactive introduction. **Tour** reopens it from the notebook. **Set up my notebook** guides you through a caption source, Sign-Speak for ASL and an optional AI provider for notes and questions. You can skip any step. Finish connecting your selected source after provider setup. The tour and sample class include a bundled Sign-Speak translation of “The quiz is on Friday.” Choose **Play ASL example** to try it without a key or a network request to the provider. Other passages require your own key.

The ASL player sits between captions and notes on large displays. On tablets it temporarily replaces the transcript. On small screens it opens over the notebook. Play, seek and speed controls stay with the video while you scroll the passage. Choose **Larger view** to fill the window, then **Restore view** or Escape to return to the passage. Press Escape again to close the panel.

## Try it

1. Choose **Try a sample class** or open a notebook and add your own captions. In **My notes**, use the toolbar for headings, lists, tasks and timestamps. **Preview** displays formatted headings and interactive checkboxes. **New** starts a separate notebook.
2. Press **ASL** beside any finalized caption to preview that line, or choose **Catch up in ASL**, set the number of recent sentences and press **Watch in ASL**. After you start typing, choose **Catch up in ASL** beside the new caption count or **While I wrote** from the recent captions menu. When you close the player, the next catch-up starts at the first part you haven't finished. If signing fails, that part stays pending. If you read the text instead, choose **Mark caught up** to dismiss the entire preview, including all its parts. Captions received while the player was open remain available for the next replay. Corrections to earlier captions can shift the boundary.
3. Bookmark an entire caption with its bookmark button. For a shorter excerpt, select caption text and choose **Save highlight** or **View in ASL**. Open **Highlights** to review, remove or export passages. Select **Review in ASL** to revisit an excerpt. Recent clips can replay without a new translation until you switch notebooks or reload. The bundled quiz example can also replay from its saved highlight after reload. Up to eight clips totaling 64 MB stay in memory. Download a video to keep that particular replay.
4. Use **Export** to download notes, highlights and the current transcript as plain text. Switching notebooks stops the live source. Transcripts stay in tab memory until reload or close. Notes and saved excerpts remain in local browser storage and are accessible to anyone using the same browser profile. Use a private device and export before clearing browser data.
5. If another tab changes the notebook you have open, your next edit saves a separate version labeled **(copy)**. Pick either version from the notebook menu. Each tab remembers its own selection. Wait for the save confirmation before leaving, particularly on browsers without Web Locks.

## Ask a Question with IRIS 5

**Ask a Question** voices your question to people nearby. **Ask AI** is the separate notebook chat. You can use the camera without a connected caption source or an AI chat provider.

1. Select caption text and choose **Ask about selection**, or choose **Ask a Question** by the captions. With single-key shortcuts enabled, press Q outside a text field. Edit the optional **Context** field to include a name or topic. Selections longer than 1,500 characters are shortened with a notice.
2. Choose **Turn on camera**, frame your face and hands, then **Start recording**. Choose **Stop recording** when finished. Recording stops after 45 seconds and is limited to 16 MB. The camera turns off. Review the video, record again or discard it. Changing clips or requesting a translation clears the previous question. Use **Restore typed draft** to bring back your last manual edit while the dialog is open.
3. Choose **Translate with IRIS 5**. The local app rebuilds the video container in memory and sends the video track and optional context hint to [Sign-Speak sign translations](https://docs.sign-speak.com/api-reference/sign/translate-a-sign-language-video-to-text) using `iris.5.glance`. This is a recording followed by a translation request. Allow time for the result. A Sign-Speak v1 inference key is required. Only share video and captions you have permission to send.
4. Review the English question and edit it before choosing **Speak aloud**. You can also type directly. Select the device voice or a [Sign-Speak speech voice](https://docs.sign-speak.com/api-reference/audio/convert-text-to-speech). The latter sends only the question text and voice settings to Sign-Speak using `tts.1`. The device option prefers local English voices, but browser services may process text online. Audio plays through the current audio output. A separately running microphone caption source may pick it up.
5. **Speak immediately after translation** skips review for subsequent translations in this dialog. Automatic translations can be wrong. **Stop speaking** stops playback. **Clear** resets the form. Escape closes the dialog and releases the camera and recording. Closing cannot retract an already submitted request. Sign-Speak keeps job results for 30 days and may charge for requests.

## AI notes and Ask AI

Open **AI provider** and choose OpenAI, Google Gemini, Anthropic Claude, OpenRouter, Ollama Cloud or local Ollama. Check the suggested model against the models available to your account. Enter your provider key and select **Use provider**. Local Ollama uses the server on port 11434 and requires an installed model. Choose a locally installed model for offline use. To enable **Custom**, set `CAPTIONCUE_AI_BASE_URL` to a trusted OpenAI-compatible base URL ending in the correct path, such as `https://your-provider.example/v1`. Set `CAPTIONCUE_AI_MODEL` for its suggested model and restart. Remote custom URLs require HTTPS.

Keys entered here stay in page memory and are passed to the local Python server for each AI request. **Disconnect** or reload to clear the key. Choosing a provider does not test credentials. **Generate notes**, **Auto-update** and **Ask** make requests that may incur fees. Use only captions you have permission to share with that provider. Switching providers can share earlier generated notes or conversation context with the new provider on your next request.

- **AI notes** groups topics, questions, examples, announcements and vocabulary. Updates send new captions, a little preceding context and previous AI notes. Long transcripts are processed in batches. **Auto-update** checks for changes every minute until you turn it off, switch notebooks, change providers, reload or encounter an error. **Add to my notes** inserts an editable copy. Generated notes are saved in the notebook and exported separately.
- **Ask** sends a question, up to six previous conversation turns and the most recent 60,000 characters of numbered captions. Your personal notes stay in your browser. Conversation history lasts for the current page session. Select a paragraph number to review the source while the transcript remains available. Check the citations and important details yourself.

## Accessibility

Open **Accessibility** for reading fonts, separate caption and notebook sizes, line length, spacing, bold type, contrast presets, custom colors and a live preview. Under **Live reading and keyboard** adjust auto-follow, drafts, arrival times, speaker labels, question markers, math, animation, screen reader announcements and optional shortcuts. Preferences are stored in this browser. The caption view selector switches between the full transcript, the last three paragraphs and the most recent sentence with optional context. Expand either pane on larger screens.

## Caption inputs

Choose **Add source**. A new source appends to this notebook. Use **Stop** before switching live sources.

- **Microphone** uses the browser's [SpeechRecognition API](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) in US English. Try desktop Chrome. Recognition depends on browser support, permission and possibly network access. The browser may send audio to its provider. Restart from Add source if the recognition session ends.
- **TypeWell** accepts an HTTPS reader link. Its optional Python adapter requires curl on PATH. Reader links are held in memory. When the reader detects a new class, AI auto-update stops. Choose **Start new notebook** to keep the classes separate and stay connected, **Continue here** to combine them, or **Disconnect**. Turn auto-update back on only if you have permission to share the new captions. Close the source when done.
- **Paste** or **Transcript file** accepts plain text and common SRT or WebVTT exports. Caption imports remove cue times and common formatting tags while preserving comparisons such as `2 < x and y > 5`. Files are limited to 1 MB.
- **Live feed** accepts an HTTPS Server-Sent Events endpoint or a secure WebSocket. Local development also allows HTTP or WS on localhost and 127.0.0.1. For SSE, allow the app origin in CORS and use text/event-stream. Send one UTF-8 caption per message, either plain text or JSON. For example, send `{"text":"Today's topic","final":false}` for a temporary draft and `{"text":"Today's topic is photosynthesis."}` to commit a caption. For SSE prefix each payload with `data: ` and terminate with a blank line. Use a bridge for providers with proprietary schemas, authorization handshakes or meeting links. Never paste an API secret into a feed URL.

## Data and limitations

Long passages are split into parts. Save full highlight preserves the entire selection. Choose Next and watch each part separately. Watching an excerpt sends up to 500 characters to [Sign-Speak generation](https://docs.sign-speak.com/api-reference/sign/generate-a-signing-avatar-video). The server polls the job and downloads the MP4 using a separate request without API credentials. PyAV converts the Sign-Speak clip in memory to H.264 with 4:2:0 color for browser playback, or VP8 WebM for browsers that report no H.264 support. Downloads use the same format as the player. The optional one-click setting sends the selected line or recent text when you press **ASL** or **Catch up in ASL**. It resets when you change notebooks or reload. Saving a highlight does not request translation. Use authorized content only. [Sign-Speak documents 30-day retention of results and media](https://docs.sign-speak.com/guides/jobs). Requests may use account credits even if the preview is closed. The avatar is an automatic translation and can make mistakes.

During an IRIS translation or ASL video request, the timer shows elapsed minutes and seconds. The stage updates as the local server prepares the request, receives queue or processing updates from Sign-Speak, and prepares any video for playback.

After a timeout, retry the same passage in this notebook or the same recording and context in the open question dialog. The browser reuses a [Sign-Speak request identifier](https://docs.sign-speak.com/guides/idempotency) for that attempt. The server remembers up to 128 recent job IDs and request fingerprints in memory so it can resume polling. Reloading, switching notebooks, changing credentials or replacing a recording can start a new billable job. This retry protection covers avatar generation and IRIS translation only.

CaptionCue is a single-user app without account sync. The server listens on loopback and keeps active TypeWell sessions in memory. The standalone notebook, provider selection, optional source adapters, ASL replay and highlight workflow are new. The question dialog brings together camera recording, a selected caption as an IRIS 5 hint, editable English and optional speech. The TypeWell decoder and class AI engine come from the existing reader. Font and KaTeX licenses are included under web.
