import { createPortal } from 'react-dom';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, advanceSessionRevision } from '../api/client.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'checking', session: null, error: '' });
  const [loggingOut, setLoggingOut] = useState(false);
  const [notice, setNotice] = useState('');
  const [loginNotice, setLoginNotice] = useState('');
  const [passwordDialog, setPasswordDialog] = useState(false);
  const passwordOpener = useRef(null);
  const generation = useRef(0);
  const mutating = useRef(false);
  const expire = useCallback(() => {
    generation.current++;
    advanceSessionRevision();
    setState({ status: 'signed-out', session: null, error: '' });
    setNotice('');
    setLoginNotice('');
    setPasswordDialog(false);
  }, []);
  const checkSession = useCallback(async (initial = false) => {
    if (mutating.current) return;
    const id = generation.current;
    if (initial) setState({ status: 'checking', session: null, error: '' });
    try {
      const session = await api.getSession();
      if (id === generation.current) setState({ status: 'signed-in', session, error: '' });
    } catch (error) {
      if (id !== generation.current) return;
      if (error.status === 401) expire();
      else if (initial) setState({ status: 'error', session: null, error: 'Unable to reach your Command Center. Check your connection and try again.' });
      // A temporary connection failure is not a logout.
    }
  }, [expire]);

  useEffect(() => {
    checkSession(true);
    const onFocus = () => checkSession();
    const onVisibility = () => { if (document.visibilityState === 'visible') checkSession(); };
    const onPageShow = event => { if (event.persisted) checkSession(true); };
    const onStorage = event => { if (event.key === 'cc-auth-event') { if (event.newValue?.startsWith('logout:')) expire(); else checkSession(); } };
    window.addEventListener('cc-session-expired', expire);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    return () => {
      generation.current++;
      window.removeEventListener('cc-session-expired', expire);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [checkSession, expire]);

  useEffect(() => {
    if (!state.session) return;
    const remaining = state.session.expiresAt - Date.now();
    if (remaining <= 0) { expire(); return; }
    const timer = setTimeout(() => { if (state.session.expiresAt <= Date.now()) expire(); else checkSession(); }, Math.min(remaining, 2147483647));
    return () => clearTimeout(timer);
  }, [state.session, expire, checkSession]);

  const broadcast = kind => { try { localStorage.setItem('cc-auth-event', `${kind}:${Date.now()}`); } catch { /* cookies still work in private mode */ } };
  const login = async credentials => {
    const id = ++generation.current;
    mutating.current = true;
    try {
      const session = await api.login(credentials);
      if (id !== generation.current) return;
      advanceSessionRevision();
      setState({ status: 'signed-in', session, error: '' });
      setNotice('');
      setLoginNotice('');
      broadcast('login');
    } finally { mutating.current = false; }
  };
  const logout = async () => {
    if (mutating.current) return;
    // Ignore session-check responses that began before the logout request.
    generation.current++;
    mutating.current = true;
    setLoggingOut(true);
    setNotice('');
    try {
      await api.logout();
      expire();
      broadcast('logout');
    } catch {
      setNotice('Sign out failed. You are still signed in. Check your connection and try again.');
    } finally { mutating.current = false; setLoggingOut(false); }
  };

  const changePassword = async passwords => {
    if (mutating.current) throw new Error('Another account request is in progress. Try again shortly.');
    generation.current++;
    mutating.current = true;
    try {
      await api.changePassword(passwords);
      expire();
      setLoginNotice('Password changed. Sign in with your new password.');
      broadcast('logout');
    } catch (error) {
      if (error.status === 401) { expire(); broadcast('logout'); }
      throw error;
    } finally { mutating.current = false; }
  };

  return <AuthContext.Provider value={{ ...state, login, logout, loggingOut, loginNotice, changePassword, openPasswordChange: opener => { passwordOpener.current = opener; setPasswordDialog(true); } }}>
    {notice && <div className="auth-notice" role="alert">{notice}<button type="button" onClick={() => setNotice('')}>Dismiss</button></div>}
    {state.status === 'checking' ? <div className="auth-loading" role="status">Checking your session…</div>
      : state.status === 'error' ? <div className="auth-loading"><p role="alert">{state.error}</p><button type="button" className="auth-submit" onClick={() => checkSession(true)}>Try again</button></div>
      : state.status === 'signed-out' ? <LoginScreen /> : children}
    {state.status === 'signed-in' && passwordDialog && createPortal(<ChangePasswordDialog onClose={() => { setPasswordDialog(false); requestAnimationFrame(() => passwordOpener.current?.isConnected && passwordOpener.current.focus()); }} />, document.body)}
  </AuthContext.Provider>;
}

function LoginScreen() {
  const { login, loginNotice } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passwordInput = useRef(null);
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try { await login({ username, password, remember }); }
    catch (error) {
      setError(error.status ? error.message : 'Unable to sign in. Check your connection and try again.');
      if (error.status === 401) { setPassword(''); passwordInput.current?.focus(); }
    } finally { setBusy(false); }
  };
  return <main className="login-page">
    <section className="login-card" aria-labelledby="login-heading">
      <div className="login-brand"><img src="/guppy.jpg" alt="" /><span>Command Center</span></div>
      <div className="login-kicker">YOUR SPACE. LESS NOISE.</div>
      <h1 id="login-heading">Welcome back</h1>
      <p className="login-intro">Sign in to get your day in order.</p>
      {loginNotice && <p className="login-success" role="status">{loginNotice}</p>}
      <form onSubmit={submit} aria-busy={busy}>
        <label className="login-label" htmlFor="login-username">Username</label>
        <input id="login-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={128} value={username} onChange={event => setUsername(event.target.value)} disabled={busy} aria-describedby={error ? 'login-error' : undefined} />
        <label className="login-label" htmlFor="login-password">Password</label>
        <div className="login-password">
          <input ref={passwordInput} id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} disabled={busy} aria-describedby={error ? 'login-error' : undefined} />
          <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Hide' : 'Show'}</button>
        </div>
        <label className="login-remember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={busy} />Remember me for 30 days</label>
        {error && <p className="login-error" id="login-error" role="alert">{error}</p>}
        <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="login-footnote">Use your existing Command Center username and password.</p>
    </section>
    <p className="login-private">Private by design. Just you and Guppy.</p>
  </main>;
}

export function ChangePasswordButton({ compact = false }) {
  const { openPasswordChange } = useAuth();
  return <button type="button" className={`sign-out${compact ? ' sign-out-compact' : ''}`} onClick={event => openPasswordChange(event.currentTarget)}>Change password</button>;
}

function ChangePasswordDialog({ onClose }) {
  const { changePassword, session } = useAuth();
  const dialog = useRef(null);
  const currentInput = useRef(null);
  const [values, setValues] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [revealed, setRevealed] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if ([...values.newPassword].length < 15 || new TextEncoder().encode(values.newPassword).length > 72) {
      setError('Use at least 15 characters, with a maximum of 72 UTF-8 bytes.'); return;
    }
    if (values.newPassword !== values.confirmPassword) { setError('The new passwords do not match.'); return; }
    if (values.newPassword === values.currentPassword) { setError('Choose a password different from your current password.'); return; }
    setBusy(true);
    setError('');
    try { await changePassword(values); }
    catch (error) {
      setError(error.status ? error.message : 'Unable to confirm the change. If it went through, sign in again using your new password.');
      if (error.status === 403) { setValues(value => ({ ...value, currentPassword: '' })); currentInput.current?.focus(); }
    } finally { setBusy(false); }
  };
  return <dialog ref={dialog} className="login-card password-dialog" aria-labelledby="password-heading" aria-describedby="password-description" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <h2 id="password-heading">Change password</h2>
    <p className="login-intro" id="password-description">Use at least 15 characters (maximum 72 UTF-8 bytes). Changing your password signs you out on all devices.</p>
    <form onSubmit={submit} aria-busy={busy}>
      <input type="text" name="username" autoComplete="username" value={session.user.username} readOnly hidden />
      {[
        ['currentPassword', 'Current password', 'current-password'],
        ['newPassword', 'New password', 'new-password'],
        ['confirmPassword', 'Confirm new password', 'new-password'],
      ].map(([name, label, autoComplete]) => <div className="password-field" key={name}>
        <label className="login-label" htmlFor={`change-${name}`}>{label}</label>
        <div className="login-password">
          <input ref={name === 'currentPassword' ? currentInput : undefined} id={`change-${name}`} name={name} type={revealed[name] ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} required disabled={busy} value={values[name]} onChange={event => setValues(value => ({ ...value, [name]: event.target.value }))} aria-describedby={error ? 'password-error' : 'password-description'} />
          <button type="button" disabled={busy} aria-label={`${revealed[name] ? 'Hide' : 'Show'} ${label.toLowerCase()}`} aria-pressed={!!revealed[name]} onClick={() => setRevealed(value => ({ ...value, [name]: !value[name] }))}>{revealed[name] ? 'Hide' : 'Show'}</button>
        </div>
      </div>)}
      {error && <p className="login-error" id="password-error" role="alert">{error}</p>}
      <div className="password-actions">
        <button type="button" className="sign-out" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="auth-submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
      </div>
    </form>
  </dialog>;
}

export function SignOutButton({ compact = false }) {
  const { logout, loggingOut } = useAuth();
  return <button type="button" className={`sign-out${compact ? ' sign-out-compact' : ''}`} onClick={logout} disabled={loggingOut} title="Sign out of Command Center" aria-label="Sign out">{loggingOut ? 'Signing out…' : 'Sign out'}</button>;
}
