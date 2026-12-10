import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store.jsx';
import MobileToday from './MobileToday.jsx';
import EmailSection from '../shared/EmailSection.jsx';
import MobileScroll from './MobileScroll.jsx';
import MobileTodo from './MobileTodo.jsx';
import MobileProjects from './MobileProjects.jsx';
import MobileCalendar from './MobileCalendar.jsx';
import Sheets from './Sheets.jsx';
import GuppyConversation from '../shared/GuppyConversation.jsx';
import { findEvent } from '../../lib/calendar.js';
import { taskCounts } from '../../lib/selectors.js';
import { fmtShort, dIso } from '../../lib/dates.js';
import { SignOutButton, ChangePasswordButton } from '../../state/auth.jsx';

const MobCtx = createContext(null);
export const useMob = () => useContext(MobCtx);

export default function MobileApp() {
  const store = useStore();
  const { view, setView, tasks, projects, P, theme, setTheme, refresh, showToast, toast, dismissToast, outage, syncedAgo, todayISO, textScale, cycleTextScale, projectsEnabled } = store;

  const [stack, setStack] = useState([]);          // sheet stack
  const [dr, setDr] = useState(null);              // task editor working copy
  const [drSync, setDrSync] = useState('idle');
  const [swipe, setSwipe] = useState(null);        // { id, dx, dragging, open }
  const [reorderMode, setReorderMode] = useState(false);
  const suppressTap = useRef(false);
  const lastMainView = useRef((() => { try { const saved=JSON.parse(localStorage.getItem('cc-mobile-view')); return view === 'chat' && ['today','todo','calendar','email','projects'].includes(saved?.back) ? saved.back : view === 'chat' ? 'today' : view; } catch {return 'today';} })()), seenOpenRequest = useRef(store.guppy.openRequest);
  useEffect(() => { if (view !== 'chat') lastMainView.current = view; try { localStorage.setItem('cc-mobile-view',JSON.stringify({view,back:lastMainView.current})); } catch { /* layout metadata only */ } }, [view]);
  useEffect(() => { if (store.guppy.openRequest > seenOpenRequest.current) { seenOpenRequest.current = store.guppy.openRequest; setView('chat'); } }, [store.guppy.openRequest, setView]);
  const presentationInitialized = useRef(false);
  useEffect(() => {
    if(!presentationInitialized.current){ presentationInitialized.current=true; if(store.guppy.surfaceOpen===true && view!=='chat'){setView('chat');return;} }
    store.guppy.setSurfaceOpen(view==='chat');
  },[view,store.guppy.setSurfaceOpen,setView]);
  const closeChat = () => { setView(lastMainView.current); requestAnimationFrame(() => document.querySelector('[aria-label="Open GUPPI chat"]')?.focus()); };
  const openReference = ref => {
    if (ref.type === 'task' && tasks.some(task => task.id === ref.id)) { setView('todo'); openTaskSheet(ref.id); }
    else if (ref.type === 'event' && findEvent(store.eventCalendar, ref.id)) { setView('calendar'); setStack([{type:'event',id:ref.id}]); }
    else if (ref.type === 'email' && store.emailItems.some(item=>item.id===ref.id)) { setStack([]); setView('email'); requestAnimationFrame(()=>[...document.querySelectorAll('[data-email-id]')].find(el=>el.dataset.emailId===ref.id)?.scrollIntoView({block:'center'})); }
    else showToast('That item is no longer in the current dashboard.');
  };

  const push = useCallback(item => setStack(s => [...s, item]), []);
  const pop = useCallback(() => setStack(s => s.slice(0, -1)), []);
  const closeAll = useCallback(() => { setStack([]); setDrSync('idle'); }, []);

  const openTaskSheet = useCallback((id, replace) => {
    const t = tasks.find(x => x.id === id);
    if (!t) return;
    setDr({ ...t });
    setDrSync('idle');
    setStack(s => [...(replace ? s.slice(0, -1) : s), { type: 'task', id }]);
  }, [tasks]);

  const { open, odCount, tdCount, attention } = taskCounts(tasks, todayISO);

  useEffect(() => {
    if (!projectsEnabled && view === 'projects') setView('today');
  }, [projectsEnabled, view, setView]);

  const titles = { today: 'Overview', todo: 'To-do', projects: 'Projects', calendar: 'Calendar', email: 'Email', chat: 'Chat' };
  const dateShort = dIso(todayISO).toLocaleDateString('en-US', { weekday: 'short', month: 'long', day: 'numeric' });
  const subs = {
    today: `${dateShort} · ${odCount} overdue, ${tdCount} due · synced ${syncedAgo ?? '–'}m ago`,
    todo: `${open.length} open tasks · synced ${syncedAgo ?? '–'}m ago`,
    projects: `${projects.length} non-complete · tap to view & edit`,
    calendar: 'Read-only · synced from Google',
    email: 'Scheduled triage · check off handled items'
  };

  const navDefs = [
    { label: 'Overview', view: 'today', count: String(attention) },
    { label: 'To-do', view: 'todo', count: String(open.length) },
    ...(projectsEnabled ? [{ label: 'Projects', view: 'projects', count: String(projects.length) }] : []),
    { label: 'Calendar', view: 'calendar', count: '' },
    { label: 'Email', view: 'email', count: '' },
    { label: 'Chat', view: 'chat', count: '' }
  ];

  const mob = {
    stack, push, pop, closeAll,
    dr, setDr, drSync, setDrSync,
    swipe, setSwipe, suppressTap,
    openTaskSheet,
    reorderMode, setReorderMode
  };

  const outageTitle = outage === 'notion' ? "Can't reach Notion" : "Can't reach Google Calendar";
  const outageSub = outage === 'notion' ? `Showing data from ${syncedAgo ?? '?'}m ago — edits queue & retry.` : 'Events may be out of date — retrying.';

  return (
    <MobCtx.Provider value={mob}>
      <div style={{ height: '100%', position: 'relative', background: 'var(--paper)', color: 'var(--ink)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

        {/* top bar */}
        <div style={{ flex: 'none', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: 'calc(6px + env(safe-area-inset-top, 0px)) 18px 10px' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 21, fontWeight: 800, lineHeight: 1.1 }}>{titles[view]}</div>
          </div>
          {view !== 'chat' && <>
          <div onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} tabIndex={0} title="Theme" style={{ width: 38, height: 38, borderRadius: 99, border: '1px solid var(--line2)', background: 'var(--card)', display: 'grid', placeItems: 'center', fontSize: 14, color: 'var(--soft)', cursor: 'pointer', flex: 'none' }}>{theme === 'dark' ? '☀' : '☾'}</div>
          <div onClick={cycleTextScale} tabIndex={0} title={'Text size · ' + Math.round(textScale * 100) + '%'} style={{ width: 38, height: 38, borderRadius: 99, border: '1px solid var(--line2)', background: 'var(--card)', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800, color: 'var(--soft)', cursor: 'pointer', flex: 'none' }}>Aa</div>

          <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--muted)', fontWeight: 600, lineHeight: 1.4 }}>{subs[view]}</div>
            <SignOutButton compact />
          </div>
          <div className="mobile-account-actions">
            <ChangePasswordButton compact />
          </div>
          </>}
          {view === 'chat' && <button type="button" className="mobile-chat-close" aria-label="Close GUPPI chat" onClick={closeChat}>✕</button>}
        </div>

        {/* connection failure banner */}
        {outage && (
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--red-soft)', borderTop: '1px solid var(--red)', borderBottom: '1px solid var(--red)', padding: '7px 18px' }}>
            <span style={{ width: 7, height: 7, borderRadius: 99, background: 'var(--red)', flex: 'none' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--red)' }}>{outageTitle}</div>
              <div style={{ fontSize: 11, color: 'var(--soft)' }}>{outageSub}</div>
            </div>
            <span onClick={() => refresh().catch(() => showToast('Still unreachable — retrying automatically'))} tabIndex={0} style={{ fontSize: 11.5, fontWeight: 800, color: '#fff', background: 'var(--red)', padding: '5px 11px', borderRadius: 6, cursor: 'pointer', flex: 'none' }}>Retry</span>
          </div>
        )}

        {view === 'today' && <MobileToday />}
        {view === 'todo' && <MobileTodo />}
        {view === 'email' && <MobileScroll><EmailSection onOpenTask={openTaskSheet} /></MobileScroll>}
        {projectsEnabled && view === 'projects' && <MobileProjects />}
        {view === 'calendar' && <MobileCalendar />}

        {view === 'chat' && <section className="mobile-chat" role="region" aria-label="GUPPI chat" onKeyDown={event=>{if(event.key==='Escape')closeChat();}}><GuppyConversation onOpenReference={openReference}/></section>}

        {/* FAB */}
        {view !== 'email' && view !== 'chat' && view !== 'calendar' && <div onClick={() => push({ type: 'qa' })} tabIndex={0} style={{ position: 'absolute', right: 16, bottom: 'calc(100px + env(safe-area-inset-bottom, 0px))', width: 54, height: 54, borderRadius: 99, background: 'var(--green)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 600, boxShadow: '0 6px 18px var(--shadow-deep)', cursor: 'pointer', zIndex: 30 }}>+</div>}

        {/* bottom nav */}
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, background: 'var(--card)', borderTop: '1px solid var(--line)', display: 'flex', padding: '6px 8px calc(14px + env(safe-area-inset-bottom, 6px))', zIndex: 30 }}>
          {navDefs.map(n => {
            const active = view === n.view;
            return (
              <button type="button" aria-label={n.view === 'chat' ? 'Open GUPPI chat' : undefined} aria-current={active ? 'page' : undefined} key={n.view} onClick={() => setView(n.view)} style={{ border: 0, fontFamily: 'inherit', background: 'transparent', flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 0', cursor: 'pointer', minHeight: 44 }}>
                <span style={{ width: 26, height: 3, borderRadius: 2, background: active ? P.green : 'transparent' }} />
                <span style={{ fontSize: 12, fontWeight: active ? 800 : 600, color: active ? P.green : P.soft }}>{n.label}</span>
                <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>{n.count}</span>
              </button>
            );
          })}
        </div>

        {view !== 'chat' && <Sheets />}

        {/* toast */}
        {toast && (
          <div className="app-toast" role="status" aria-live="polite" style={{ position: 'absolute', left: '50%', bottom: 'calc(108px + env(safe-area-inset-bottom, 0px))', transform: 'translateX(-50%)', background: 'var(--toast-bg)', color: 'var(--toast-text)', fontSize: 12.5, fontWeight: 600, padding: '9px 16px', borderRadius: 99, boxShadow: '0 6px 20px var(--shadow-deep)', zIndex: 60, animation: 'toastIn .18s ease', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 12, maxWidth: '88%' }}>
            <span className="app-toast-message">{toast.msg}</span>
            {toast.actionLabel && <button type="button" className="app-toast-action" onClick={() => { if (toast.action) toast.action(); dismissToast(); }}>{toast.actionLabel}</button>}
          </div>
        )}
      </div>
    </MobCtx.Provider>
  );
}
