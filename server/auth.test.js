import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import session from 'express-session';
import sessionFileStore from 'session-file-store';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAuth } from './auth.js';

const origin = 'https://dashboard.example.test';
const password = 'test-only-correct-horse';
const config = { username: 'chris', passwordHash: bcrypt.hashSync(password, 4), sessionSecret: 'a'.repeat(64), origin };

async function fixture(t, options = {}) {
  const { authConfig = config, ...authOptions } = options;
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api', createAuth(authConfig, { store: new session.MemoryStore(), ...authOptions }));
  app.get('/api/private', (_req, res) => res.json({ private: true }));
  app.post('/api/private', (_req, res) => res.json({ written: true }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  return async (path, { body, cookie, method = body ? 'POST' : 'GET', requestOrigin = origin, ...extra } = {}) => fetch(base + path, {
    method,
    headers: { 'x-forwarded-proto': 'https', ...(requestOrigin ? { origin: requestOrigin } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...extra.headers },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const login = request => request('/auth/login', { body: { username: config.username, password } });
const cookieFrom = res => res.headers.get('set-cookie')?.split(';')[0];

test('correct credentials create a secure session that authorizes private requests', async t => {
  const request = await fixture(t);
  const before = Date.now();
  const response = await login(request);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.user, { username: config.username });
  assert.ok(body.expiresAt >= before + 12 * 60 * 60 * 1000);
  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /^__Host-cc_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\//);
  assert.doesNotMatch(setCookie, /Domain=/);
  const cookie = cookieFrom(response);
  assert.equal((await request('/private', { cookie })).status, 200);
  assert.equal((await request('/auth/session', { cookie })).status, 200);
});

test('invalid credentials never create a session', async t => {
  const request = await fixture(t);
  for (const body of [
    { username: config.username, password: 'wrong' },
    { username: 'unknown', password },
  ]) {
    const response = await request('/auth/login', { body });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Incorrect username or password' });
    assert.equal(response.headers.get('set-cookie'), null);
  }
});

test('malformed login input is rejected, including bcrypt truncation', async t => {
  const request = await fixture(t, { loginLimit: 20 });
  for (const body of [{}, { username: [], password }, { username: config.username, password: {} }, { username: config.username, password: 'x'.repeat(73) }, { username: config.username, password, remember: 'false' }]) {
    assert.equal((await request('/auth/login', { body })).status, 400);
  }
});

test('remember me sets a persistent cookie; normal login is browser-session only', async t => {
  const request = await fixture(t);
  const regular = await login(request);
  assert.doesNotMatch(regular.headers.get('set-cookie'), /Expires=|Max-Age=/);
  const response = await request('/auth/login', { body: { username: config.username, password, remember: true } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /Expires=/);
  assert.ok((await response.json()).expiresAt > Date.now() + 29 * 24 * 60 * 60 * 1000);
});

test('cross-origin and origin-less writes are refused, even with a valid session', async t => {
  const request = await fixture(t);
  const cookie = cookieFrom(await login(request));
  for (const requestOrigin of ['https://evil.test', null]) {
    assert.equal((await request('/auth/login', { requestOrigin, body: { username: config.username, password } })).status, 403);
    assert.equal((await request('/private', { requestOrigin, cookie, body: {} })).status, 403);
    assert.equal((await request('/auth/logout', { requestOrigin, cookie, method: 'POST' })).status, 403);
  }
  assert.equal((await request('/private', { cookie, body: {} })).status, 200);
});

test('logout revokes the session and clears the secure cookie', async t => {
  const request = await fixture(t);
  const cookie = cookieFrom(await login(request));
  const response = await request('/auth/logout', { method: 'POST', cookie });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
  assert.equal((await request('/private', { cookie })).status, 401);
  assert.equal((await request('/auth/session', { cookie })).status, 401);
});

test('signing in rotates session IDs and invalidates the previous session', async t => {
  const request = await fixture(t);
  const oldCookie = cookieFrom(await login(request));
  const response = await request('/auth/login', { cookie: oldCookie, body: { username: config.username, password } });
  const cookie = cookieFrom(response);
  assert.notEqual(cookie, oldCookie);
  assert.equal((await request('/private', { cookie: oldCookie })).status, 401);
  assert.equal((await request('/private', { cookie })).status, 200);
});

test('sessions stop authorizing at the absolute expiry time', async t => {
  const request = await fixture(t, { sessionMs: 20 });
  const cookie = cookieFrom(await login(request));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal((await request('/private', { cookie })).status, 401);
});

test('repeated failed sign-ins are rate limited', async t => {
  const request = await fixture(t, { loginLimit: 2 });
  for (let i = 0; i < 2; i++) assert.equal((await request('/auth/login', { body: { username: config.username, password: 'wrong' } })).status, 401);
  const response = await login(request);
  assert.equal(response.status, 429);
  assert.ok(response.headers.get('retry-after'));
});

test('sessions persist across store instances and a credential change revokes them', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-auth-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const FileStore = sessionFileStore(session);
  const newStore = () => new FileStore({ path: dir, reapInterval: -1, retries: 0, logFn: () => {} });
  const first = await fixture(t, { store: newStore() });
  const cookie = cookieFrom(await login(first));
  const second = await fixture(t, { store: newStore() });
  assert.equal((await second('/private', { cookie })).status, 200);
  const changed = await fixture(t, { store: newStore(), authConfig: { ...config, passwordHash: bcrypt.hashSync('changed-password', 4) } });
  assert.equal((await changed('/private', { cookie })).status, 401);
  assert.equal((await second('/auth/logout', { cookie, method: 'POST' })).status, 200);
  assert.equal((await first('/private', { cookie })).status, 401);
});

test('private API is denied without a session and sends no browser auth challenge', async t => {
  const request = await fixture(t);
  const response = await request('/private');
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});
