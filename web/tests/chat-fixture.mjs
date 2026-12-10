// Deterministic browser-test fixture only. Never connects to Hermes or live integrations.
import { EventEmitter } from 'node:events';
export function chatFixture({images}={}) {
  const events = new EventEmitter();
  let messages = [], prompts = [], running = false, timers = [], context = null;
  const snapshot = () => ({ messages, prompts, running, hasOlder: false, source: 'test-fixture' });
  const emit = value => events.emit('update', value);
  const later = (fn, ms) => { const timer = setTimeout(fn, ms); timers.push(timer); };
  const complete = text => { messages = [...messages, { id: String(messages.length), mine: false, text }]; running = false; prompts = []; emit({ type: 'snapshot', ...snapshot() }); };
  return {
    snapshot: async () => snapshot(),
    subscribe: (_username, listener) => { events.on('update', listener); return () => events.off('update', listener); },
    send: async (_username, body) => {
      context = body.context; running = true;
      messages = [...messages, { id: String(messages.length), mine: true, text: body.text||'Image attached',images:images?.clean(_username,body.images||[])||[] }];
      emit({ type: 'accepted', text: body.text||'Image attached', images:images?.clean(_username,body.images||[])||[] });
      if (body.text === 'request-approval' || body.text === 'request-clarification') {
        const approval = body.text === 'request-approval';
        const prompt = { kind: approval ? 'approval' : 'clarify', id: 'fixture-prompt', generation: 1, question: approval ? 'Approve the fixture action?' : 'Which view do you prefer?', command: approval ? 'fixture-read-only-command' : undefined, choices: approval ? ['once', 'deny'] : ['To-do', 'Calendar'], multi: false };
        prompts = [prompt]; later(() => emit({ type: 'prompt', prompt }), 100);
      } else {
        later(() => emit({ type: 'delta', text: 'Streaming fixture' }), 100);
        later(() => complete(`Saved fixture reply: ${body.text}`), 1200);
      }
      return { ok: true, admissionId: 'fixture-admission' };
    },
    stop: async () => { timers.forEach(clearTimeout); complete('Stopped by you.'); return { ok: true }; },
    respond: async (_username, body) => { emit({ type: 'settled', id: body.id }); complete('Fixture answer received: ' + (body.choice || body.answer)); return { ok: true }; },
    reset: () => { timers.forEach(clearTimeout); timers = []; messages = []; prompts = []; running = false; context = null; },
    seed: rows => { messages = rows; running = false; prompts = []; emit({type:'snapshot',...snapshot()}); },
    inspect: () => ({ ...snapshot(), context, listeners: events.listenerCount('update') }),
    disconnect: () => emit({ type: 'disconnected' }),
  };
}
