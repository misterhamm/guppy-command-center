import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatWorkspace } from '../../server/chat-workspace.js';
import express from '../../server/node_modules/express/index.js';
import session from '../../server/node_modules/express-session/index.js';
import bcrypt from '../../server/node_modules/bcryptjs/index.js';
import { createAuth } from '../../server/auth.js';
import { createChatRouter } from '../../server/chat-router.js';
import {createVoiceTestRouter,VoiceTestService} from '../../server/voice-test.js';
import {voiceAudioFixture} from './voice-fixture.mjs';
import { chatFixture } from './chat-fixture.mjs';
import { buildTasks, buildCalendar } from '../../server/mockData.js';

const app = express();
app.use('/api', createAuth({
  username: 'chris', passwordHash: bcrypt.hashSync('browser-test-only', 4),
  sessionSecret: 'b'.repeat(64), origin: 'http://127.0.0.1:8799',
}, { store: new session.MemoryStore(), secure: false, loginLimit: 100, passwordLimit: 100, persistPasswordHash: async () => {} }));
const workspaceDirectory = mkdtempSync(path.join(os.tmpdir(), 'cc-browser-workspace-'));
const workspace = new ChatWorkspace({ directory: workspaceDirectory });
process.on('exit', () => rmSync(workspaceDirectory, {recursive:true,force:true}));
const chat = chatFixture({images:workspace.images});
const voiceAudio=new VoiceTestService({request:async(path,body)=>{if(path==='/api/config')return {stt:{provider:'local'},tts:{provider:'edge'}};if(path==='/api/audio/transcribe')return {ok:true,provider:'local',transcript:'Browser voice fixture'};if(path==='/api/audio/speak')return {ok:true,provider:'edge',data_url:voiceAudioFixture};throw Error('Unexpected voice fixture request');}});
app.use('/api/guppy/voice-test',createVoiceTestRouter({limit:100,service:voiceAudio}));
app.use('/api/guppy', createChatRouter({ service: chat, workspace, voiceAudio, heartbeatMs: 100 }));
app.use(express.json());
app.post('/api/__test/chat/reset', (_req, res) => { chat.reset(); res.json({ ok: true }); });
app.post('/api/__test/chat/disconnect', (_req, res) => { chat.disconnect(); res.json({ ok: true }); });
app.post('/api/__test/chat/seed', (req,res) => { chat.seed(req.body.messages); res.json({ok:true}); });
app.get('/api/__test/chat/state', (_req, res) => res.json(chat.inspect()));
app.get('/api/tasks', (_req, res) => res.json({ tasks: buildTasks(), source: 'test-fixture' }));
app.get('/api/email-review', (_req, res) => res.json({ source: 'test-fixture', items: [], reviewedAt: new Date().toISOString(), scanStart: null, scanEnd: null, pending: false }));
app.get('/api/email-review/archive-actions', (_req, res) => res.json({ actions: [] }));
app.get('/api/calendar', (req,res)=>{try{res.json({weeks:buildCalendar(req.query.weekStart),source:'test-fixture'});}catch(error){res.status(400).json({error:error.message});}});
app.use(express.static(new URL('../.test-build', import.meta.url).pathname));
app.listen(8799, '127.0.0.1');
