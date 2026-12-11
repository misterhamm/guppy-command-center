# Free voice check

Scope: add an explicitly diagnostic voice check to the existing Command Center Chat, not an agent conversation. Android/Comet is primary; desktop Comet/Edge is included. No paid services, provider/dependency/configuration changes, task execution, chat submission, or background capture.

- Authenticated, same-origin bounded POST `/api/guppy/voice-test` only. Restrict recording formats and bytes; decode via pipe-only ffmpeg to at most 12 seconds of mono PCM before any provider request. One processing slot plus rate limiting.
- Reuse the existing default-profile Hermes audio endpoints over loopback; keep its standing credential server-side. Require local transcription and Edge synthesis before each stage. Never call agent or full-duplex paid endpoints.
- Clearly label the echo as a diagnostic reply. Disclose server transcription and the transcript's trip to Microsoft's free Edge service before recording. No app audio/transcript persistence.
- Manual Start/Stop, 12-second cap, cancellation, permission/error handling, replay fallback for autoplay restrictions, useful timing. Stop microphone tracks on completion, dismissal, hidden page, errors and unmount; ignore late async completions. Preserve private chat drafts and conversation untouched.
- Tests: service validation/free-provider guards/decoding/concurrency; auth/CSRF/expiry; real fake-device browser capture and playback; permission denial/cancel/late grants/autoplay failure; desktop/phone/short screens. Browser fixtures are not Comet microphone proofs.
- Run isolated builds, full regression suites, deploy through existing workflow, then live authenticated synthetic audio and browser checks. Leave actual Android/Comet mic and speaker validation for Chris.
