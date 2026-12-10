import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { ChatImages } from './chat-images.js';
const bad = message => Object.assign(new Error(message), { status: 400 });
export function cleanReferences(value = []) {
  if (!Array.isArray(value) || value.length > 3) throw bad('Attach at most three references.');
  const seen = new Set();
  return value.map(ref => {
    if (!ref || !['task','email','event'].includes(ref.type) || typeof ref.id !== 'string' || !ref.id || ref.id.length > 300 || /[\x00-\x1f]/.test(ref.id) || typeof ref.title !== 'string' || !ref.title.trim() || ref.title.length > 300 || /[\x00-\x1f]/.test(ref.title)) throw bad('Invalid dashboard reference.');
    return { type: ref.type, id: ref.id, title: ref.title };
  }).filter(ref => { const key = ref.type + ':' + ref.id; if (seen.has(key)) return false; seen.add(key); return true; });
}
export class ChatWorkspace {
  constructor({ directory = '/var/lib/guppy-command-center/chat-workspaces', images } = {}) { this.directory = directory; this.images = images || new ChatImages({directory:path.join(directory,'images')}); }
  file(username, deviceId) {
    if (typeof deviceId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(deviceId)) throw bad('Invalid workspace device.');
    return path.join(this.directory, createHash('sha256').update(username + '\0' + deviceId).digest('hex') + '.json');
  }
  get(username, deviceId) {
    const file = this.file(username, deviceId);
    try { const state=JSON.parse(readFileSync(file, 'utf8')); return {...state,images:this.images.clean(username,state.images || [])}; }
    catch (error) { if (error.code === 'ENOENT') return { revision: 0, text: '', references: [], images: [] }; throw error; }
  }
  put(username, body = {}) {
    if (!body || Object.keys(body).some(key => !['deviceId','revision','text','references','images'].includes(key)) || !Number.isSafeInteger(body.revision) || body.revision < 0 || typeof body.text !== 'string' || Buffer.byteLength(body.text) > 16000) throw bad('Invalid draft. Use at most 16 KB.');
    const file = this.file(username, body.deviceId), references = cleanReferences(body.references);
    const previous = this.get(username, body.deviceId);
    if (previous.revision !== body.revision) throw Object.assign(new Error('Another tab changed this draft. Reload the saved draft before continuing.'), { status: 409 });
    const images=this.images.clean(username,body.images === undefined ? previous.images.map(image=>image.id) : body.images);
    const state = { revision: previous.revision + 1, text: body.text, references, images: images.map(image=>image.id) };
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const temporary = file + '.' + randomUUID() + '.tmp';
    try {
      const fd = openSync(temporary, 'wx', 0o600);
      try { writeFileSync(fd, JSON.stringify(state) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, file);
      const dir = openSync(this.directory, 'r'); try { fsyncSync(dir); } finally { closeSync(dir); }
    } finally { try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    return {...state,images};
  }
}
