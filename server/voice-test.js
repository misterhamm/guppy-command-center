// Bounded reusable speech and an isolated diagnostic. No agent admission in this module.
import { Router, json } from 'express';
import { rateLimit } from 'express-rate-limit';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
const exec = promisify(execFile);
const MAX_UPLOAD = 1024 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });
const unavailable = () => fail(503, 'Voice services are unavailable. No chat message was sent. Try again.');

async function serviceToken() {
  const { stdout } = await exec('systemctl', ['show', 'hermes-dashboard.service', '--property=MainPID', '--value'], { timeout: 3000, maxBuffer: 1024 });
  const pid = stdout.trim();
  if (!/^[1-9]\d*$/.test(pid)) throw unavailable();
  const values = (await readFile('/proc/' + pid + '/environ', 'utf8')).split('\0');
  const prefix = 'HERMES_DASHBOARD_SESSION_TOKEN=';
  let token = values.find(value => value.startsWith(prefix))?.slice(prefix.length);
  if (token?.startsWith('file:')) token = (await readFile(token.slice(5), 'utf8')).trim();
  if (!token || token.length > 8192) throw unavailable();
  return token;
}

export async function nativeVoiceRequest(path, body, signal) {
  if (!['/api/config', '/api/audio/transcribe', '/api/audio/speak'].includes(path)) throw unavailable();
  const token = await serviceToken();
  const response = await fetch('http://127.0.0.1:9119' + path, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error',
    headers: { 'X-Hermes-Session-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000)
  });
  if (!response.ok) { await response.body?.cancel(); throw unavailable(); }
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 3 * 1024 * 1024) { await response.body.cancel().catch(() => {}); throw unavailable(); }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw unavailable(); }
}

function recording(body) {
  if (!body || Array.isArray(body) || Object.keys(body).some(key => key !== 'dataUrl') || typeof body.dataUrl !== 'string') throw fail(400, 'Invalid voice recording.');
  const match = /^data:(audio\/(webm|ogg|wav|mp4)(?:;codecs=(?:opus|pcm|mp4a\.40\.2))?);base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.dataUrl);
  if (!match) throw fail(415, 'Use a WebM, Ogg, WAV or MP4 audio recording.');
  if (match[3].length > Math.ceil(MAX_UPLOAD / 3) * 4) throw fail(413, 'Recording is too large. Keep it under 12 seconds.');
  const bytes = Buffer.from(match[3], 'base64');
  if (!bytes.length || bytes.length > MAX_UPLOAD || bytes.toString('base64') !== match[3]) throw fail(400, 'Invalid voice recording.');
  return { bytes, format: { webm: 'matroska', ogg: 'ogg', wav: 'wav', mp4: 'mov' }[match[2]] };
}

export async function normalizeRecording(input) {
  // Pipes only: no uploaded filenames, network protocols, external references or retained files.
  const work = exec('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe', '-f', input.format, '-i', 'pipe:0', '-t', '13', '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { timeout: 15000, maxBuffer: 450000, encoding: 'buffer' });
  work.child.stdin.on('error', () => {}); work.child.stdin.end(input.bytes);
  let pcm;
  try { pcm = (await work).stdout; } catch { throw fail(415, 'This recording could not be decoded. Record another sentence.'); }
  if (pcm.length > 12.25 * 32000) throw fail(413, 'Keep the recording under 12 seconds.');
  if (pcm.length < 1600) throw fail(400, 'Recording was too short. Try a full sentence.');
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
  return 'data:audio/wav;base64,' + wav.toString('base64');
}

export class VoiceTestService {
  constructor({ request = nativeVoiceRequest, normalize = normalizeRecording } = {}) { this.request = request; this.normalize = normalize; this.busy = false; }
  async freeOnly(signal) {
    const config = await this.request('/api/config', undefined, signal);
    if (config.stt?.enabled === false || config.stt?.provider !== 'local' || config.tts?.provider !== 'edge') {
      throw fail(409, 'Voice requires local transcription and free Edge speech. No provider settings were changed.');
    }
  }
  async withSlot(action) {
    if (this.busy) throw fail(429, 'Another voice request is processing. Wait a moment and try again.');
    this.busy = true;
    try { return await action(); } finally { this.busy = false; }
  }
  async transcribeCore(input, signal) {
    const started = performance.now(), dataUrl = await this.normalize(input);
    await this.freeOnly(signal);
    const beforeText = performance.now();
    const text = await this.request('/api/audio/transcribe', { data_url: dataUrl, mime_type: 'audio/wav' }, signal);
    if (text.provider !== 'local' || text.ok !== true || typeof text.transcript !== 'string') throw unavailable();
    return { transcript: text.transcript.trim().slice(0, 1500), timings: { transcribeMs: Math.round(performance.now()-beforeText), totalMs: Math.round(performance.now()-started) } };
  }
  async transcribe(body, signal) {
    const input = recording(body);
    return this.withSlot(() => this.transcribeCore(input, signal));
  }
  async speechCore(text, signal) {
    await this.freeOnly(signal);
    const started = performance.now();
    const speech = await this.request('/api/audio/speak', { text }, signal);
    if (speech.ok !== true || speech.provider !== 'edge' || typeof speech.data_url !== 'string' || !/^data:audio\/(?:mpeg|wav|ogg);base64,[A-Za-z0-9+/]+=*$/.test(speech.data_url) || speech.data_url.length > 2*1024*1024) throw unavailable();
    return { audioDataUrl: speech.data_url, timings: { synthesizeMs: Math.round(performance.now()-started) } };
  }
  async speak(text, signal) {
    if(typeof text!=='string'||!text.trim()||text.length>1200)throw fail(400,'Invalid spoken reply.');
    return this.withSlot(() => this.speechCore(text,signal));
  }
  async check(body, signal) {
    const input = recording(body);
    return this.withSlot(async () => {
      const started = performance.now(), decoded = await this.transcribeCore(input, signal);
      if (!decoded.transcript) return { diagnostic:true, transcript:'', reply:'', audioDataUrl:null, timings:decoded.timings };
      const reply = 'Voice check complete. I heard: '+decoded.transcript.slice(0,180)+'. This was a test, not a chat request.';
      const speech = await this.speechCore(reply, signal);
      return { diagnostic:true, transcript:decoded.transcript, reply, audioDataUrl:speech.audioDataUrl, timings:{...decoded.timings,...speech.timings,totalMs:Math.round(performance.now()-started)} };
    });
  }
}

export function createVoiceTestRouter({ service = new VoiceTestService(), limit = 10 } = {}) {
  const router = Router();
  router.post('/', rateLimit({ windowMs: 10 * 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many voice checks. Wait a few minutes and try again.' } }), json({ limit: '1500kb' }), async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await service.check(req.body, controller.signal);
      if (!await req.checkAuth()) return res.status(401).json({ error: 'Sign in again. The voice result was discarded.' });
      res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).json(result);
    } catch (error) {
      if (res.destroyed) return;
      const status = [400, 409, 413, 415, 429].includes(error.status) ? error.status : 503;
      res.status(status).json({ error: status === 503 ? unavailable().message : error.message });
    }
  });
  router.use((error, req, res, next) => res.status(error.status === 413 ? 413 : 400).json({ error: error.status === 413 ? 'Recording is too large.' : 'Invalid voice request.' }));
  return router;
}
