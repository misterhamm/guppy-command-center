import { Router, json } from 'express';
import session from 'express-session';
import sessionFileStore from 'session-file-store';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { readFileSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';

const FileStore = sessionFileStore(session);
const SESSION_MS = 12 * 60 * 60 * 1000;
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

export function loadAuthConfig(file = process.env.CC_AUTH_FILE || '/etc/guppy-command-center/auth.json') {
  const config = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof config.username !== 'string' || !config.username ||
      !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(config.passwordHash) ||
      typeof config.sessionSecret !== 'string' || config.sessionSecret.length < 64 ||
      !config.origin || new URL(config.origin).origin !== config.origin) {
    throw new Error('Invalid Command Center auth configuration');
  }
  return config;
}

// Atomic replacement prevents a partial write from locking the owner out.
export function savePasswordHash(file, passwordHash, expectedHash) {
  const current = loadAuthConfig(file);
  if (current.passwordHash !== expectedHash) throw new Error('Credentials changed; reload before trying again');
  if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(passwordHash)) throw new Error('Invalid password hash');
  const temporary = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    writeFileSync(fd, JSON.stringify({ ...current, passwordHash }) + '\n');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, file);
  } finally {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

export function createFileAuth(file = process.env.CC_AUTH_FILE || '/etc/guppy-command-center/auth.json', options = {}) {
  return createAuth(loadAuthConfig(file), { ...options, persistPasswordHash: (hash, expected) => savePasswordHash(file, hash, expected) });
}

export function createAuth(config, { store, secure = true, sessionMs = SESSION_MS, rememberMs = REMEMBER_MS, loginLimit = 10, passwordLimit = 5, persistPasswordHash } = {}) {
  const router = Router();
  const cookieName = secure ? '__Host-cc_session' : 'cc_session';
  const cookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  // Changing username or password invalidates all old sessions, even after restart.
  config = { ...config };
  const version = () => createHash('sha256').update(config.username + '\0' + config.passwordHash).digest('hex');
  let credentialVersion = version();
  let passwordChangeInProgress = false;
  if (!store) {
    const dir = process.env.CC_SESSION_DIR || '/var/lib/guppy-command-center/sessions';
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    store = new FileStore({ path: dir, ttl: Math.ceil(rememberMs / 1000), retries: 0, reapInterval: 3600, logFn: message => console.error('[sessions]', message) });
  }
  // Sessions are immutable after login with absolute expiry. Do not let a slow
  // in-flight response touch/recreate a session file after logout destroys it.
  store.touch = (_id, _session, callback) => callback();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  router.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        (req.get('origin') !== config.origin || req.get('sec-fetch-site') === 'cross-site')) {
      return res.status(403).json({ error: 'Request origin not allowed' });
    }
    next();
  });
  router.use(session({ name: cookieName, secret: config.sessionSecret, store, resave: false, saveUninitialized: false, rolling: false, cookie: cookieOptions }));
  const signedIn = req => req.session.user?.username === config.username && req.session.credentialVersion === credentialVersion && req.session.expiresAt > Date.now();
  const payload = req => ({ user: req.session.user, expiresAt: req.session.expiresAt });

  router.get('/auth/session', (req, res) => {
    if (!signedIn(req)) return res.status(401).json({ error: 'Sign in required' });
    res.json(payload(req));
  });
  router.post('/auth/login', rateLimit({
    windowMs: 15 * 60 * 1000, limit: loginLimit, standardHeaders: 'draft-8', legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Too many sign-in attempts. Try again in 15 minutes.' },
  }), json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const { username, password, remember } = req.body || {};
      if (typeof username !== 'string' || username.length > 128 || typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 || (remember !== undefined && typeof remember !== 'boolean')) {
        return res.status(400).json({ error: 'Enter a valid username and password' });
      }
      // Check the hash even for a wrong username to avoid a username timing oracle.
      const loginVersion = credentialVersion;
      const valid = await bcrypt.compare(password, config.passwordHash);
      if (!valid || username !== config.username || loginVersion !== credentialVersion) return res.status(401).json({ error: 'Incorrect username or password' });
      req.session.regenerate(error => {
        if (error) return next(error);
        if (loginVersion !== credentialVersion) return res.status(401).json({ error: 'Credentials changed. Sign in again.' });
        req.session.user = { username: config.username };
        req.session.credentialVersion = credentialVersion;
        req.session.expiresAt = Date.now() + (remember ? rememberMs : sessionMs);
        if (remember) req.session.cookie.maxAge = rememberMs;
        req.session.save(error => error ? next(error) : res.json(payload(req)));
      });
    } catch (error) { next(error); }
  });
  router.post('/auth/logout', (req, res, next) => {
    req.session.destroy(error => {
      if (error) return next(error);
      res.clearCookie(cookieName, cookieOptions);
      res.json({ ok: true });
    });
  });
  router.use((req, res, next) => {
    if (!signedIn(req)) return res.status(401).json({ error: 'Sign in required' });
    // Long-lived streams must re-check the persistent store, not a stale request snapshot.
    req.checkAuth = () => new Promise(resolve => store.get(req.sessionID, (error, saved) => resolve(!error && !!saved && signedIn({ session: saved }))));
    next();
  });
  router.post('/auth/password', rateLimit({
    windowMs: 15 * 60 * 1000, limit: passwordLimit, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many password-change attempts. Try again in 15 minutes.' },
  }), json({ limit: '4kb' }), async (req, res, next) => {
    if (passwordChangeInProgress) return res.status(409).json({ error: 'A password change is in progress. Try again shortly.' });
    passwordChangeInProgress = true;
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body || {};
      if (typeof currentPassword !== 'string' || !currentPassword || Buffer.byteLength(currentPassword) > 72 ||
          typeof newPassword !== 'string' || [...newPassword].length < 15 || Buffer.byteLength(newPassword) > 72 ||
          typeof confirmPassword !== 'string' || newPassword !== confirmPassword || newPassword === currentPassword) {
        return res.status(400).json({ error: 'Use a different password with at least 15 characters (maximum 72 UTF-8 bytes), and make sure both new passwords match.' });
      }
      const oldHash = config.passwordHash;
      if (!await bcrypt.compare(currentPassword, oldHash)) return res.status(403).json({ error: 'Current password is incorrect' });
      const hash = await bcrypt.hash(newPassword, 12);
      // Re-check after asynchronous hashing; a concurrent request must not revive
      // a session or overwrite credentials verified against an older version.
      if (!signedIn(req) || config.passwordHash !== oldHash) return res.status(401).json({ error: 'Sign in required' });
      if (!persistPasswordHash) return res.status(503).json({ error: 'Password changes are unavailable' });
      await persistPasswordHash(hash, oldHash);
      config.passwordHash = hash;
      credentialVersion = version();
      res.clearCookie(cookieName, cookieOptions);
      // Even if deleting this session fails, its old credential version can
      // never authorize again. Persistence has already succeeded.
      req.session.destroy(error => {
        if (error) console.error('[auth] Unable to remove revoked session');
        res.json({ ok: true });
      });
    } catch (error) { next(error); }
    finally { passwordChangeInProgress = false; }
  });
  return router;
}
