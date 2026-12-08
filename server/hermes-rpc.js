// Server-only native Hermes client. Single-use tickets never reach a browser or log.
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

export class HermesRPC extends EventEmitter {
  constructor({ attach = async () => {
    const { stdout } = await exec(process.env.CC_HERMES_CLI || '/usr/local/lib/hermes-agent/.hermes/bin/hermes', ['gateway', 'attach', '--json'], { timeout: 15000, maxBuffer: 65536 });
    return JSON.parse(stdout);
  }, Socket = WebSocket } = {}) {
    super(); this.attach = attach; this.Socket = Socket; this.pending = new Map(); this.sequence = 0;
  }
  async connect() {
    const attachment = await this.attach();
    const url = new URL(attachment.url);
    if (url.protocol !== 'ws:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/api/ws') throw new Error('Hermes must be on loopback');
    const socket = this.socket = new this.Socket(url.href, attachment.protocols);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new Error('Hermes connection timed out')); }, 15000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Hermes connection failed')); }, { once: true });
      socket.addEventListener('message', event => this.receive(String(event.data)));
      socket.addEventListener('close', () => {
        clearInterval(this.heartbeat);
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Hermes disconnected')); }
        this.pending.clear(); this.emit('disconnected');
      });
    });
    const runtime = await this.call('runtime.describe');
    if (!runtime.capabilities?.includes('durable-admission-v1')) { this.close(); throw new Error('Hermes session API is unavailable'); }
    this.heartbeat = setInterval(() => this.call('ping').catch(() => this.close()), 15000);
    this.heartbeat.unref();
    return this;
  }
  receive(data) {
    for (const line of data.split('\n').filter(Boolean)) {
      let frame; try { frame = JSON.parse(line); } catch { this.close(); return; }
      if (frame.method === 'event') { this.emit('event', frame.params); continue; }
      if (frame.method && frame.id !== undefined) {
        this.socket.send(JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'This client does not support that interaction' } }));
        continue;
      }
      const pending = this.pending.get(frame.id);
      if (!pending) continue;
      this.pending.delete(frame.id); clearTimeout(pending.timer);
      if (frame.error) { const error = new Error('Hermes request was refused'); error.reason = frame.error.data?.reason || frame.error.message; pending.reject(error); }
      else pending.resolve(frame.result);
    }
  }
  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.socket?.readyState !== 1) return reject(new Error('Hermes is not connected'));
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Hermes request timed out')); }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }
  close() { clearInterval(this.heartbeat); this.socket?.close(); }
}
