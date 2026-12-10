import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useStore } from '../../state/store.jsx';
import Sidebar from './Sidebar.jsx';
import TodayView from './TodayView.jsx';
import EmailSection from '../shared/EmailSection.jsx';
import TodoView from './TodoView.jsx';
import ProjectsView from './ProjectsView.jsx';
import CalendarView from './CalendarView.jsx';
import EditDrawer from './EditDrawer.jsx';
import ProjectPopover from './ProjectPopover.jsx';
import EventPopover from './EventPopover.jsx';
import GuppyPanel from './GuppyPanel.jsx';
import { findEvent } from '../../lib/calendar.js';
function layoutPrefs() { try { return JSON.parse(localStorage.getItem('cc-layout')) || {}; } catch { return {}; } }

const DeskCtx = createContext(null);
export const useDesk = () => useContext(DeskCtx);

export default function DesktopApp() {
  const store = useStore();
  const { view, setView, tasks, outage, syncedAgo, toast, dismissToast, showToast, refresh, qaSet, projectsEnabled } = store;

  const [menu, setMenu] = useState(null);            // open dropdown key
  const [selId, setSelId] = useState(null);          // keyboard-selected task
  const [drawerTask, setDrawerTask] = useState(null);// working copy in the drawer
  const [expId, setExpId] = useState(null);          // expanded project popover
  const [evId, setEvId] = useState(null);            // event popover
  const [guppyOpen, setGuppyOpen] = useState(() => store.guppy.surfaceOpen ?? (view === 'chat' || layoutPrefs().open === true));
  useEffect(() => { store.guppy.setSurfaceOpen(guppyOpen); }, [guppyOpen,store.guppy.setSurfaceOpen]);
  const previousMainView = useRef((() => { try { const saved=JSON.parse(localStorage.getItem('cc-mobile-view')); return view === 'chat' && ['today','todo','calendar','email','projects'].includes(saved?.back) ? saved.back : view === 'chat' ? 'today' : view; } catch { return 'today'; } })());
  useEffect(() => { if(view!=='chat') previousMainView.current=view; }, [view]);
  const [navCollapsed, setNavCollapsed] = useState(() => layoutPrefs().collapsed === true);
  const [chatFull, setChatFull] = useState(() => view === 'chat' || layoutPrefs().full === true);
  const [chatWidth, setChatWidth] = useState(() => { const width = layoutPrefs().width; return Number.isFinite(width) ? Math.max(320, Math.min(640, width)) : 380; });
  const shell = useRef(null), [shellWidth, setShellWidth] = useState(0);
  useEffect(() => { const observer = new ResizeObserver(([entry]) => setShellWidth(entry.contentRect.width)); observer.observe(shell.current); return () => observer.disconnect(); }, []);
  const maxChatWidth = Math.min(640, shellWidth - (navCollapsed ? 64 : 210) - 580 - 8);
  const dockFits = maxChatWidth >= 320;
  const fullPage = guppyOpen && (chatFull || !dockFits || view === 'chat');
  useEffect(() => { try { localStorage.setItem('cc-layout', JSON.stringify({ collapsed: navCollapsed, open: guppyOpen, full: chatFull, width: chatWidth })); } catch { /* layout metadata only */ } }, [navCollapsed, guppyOpen, chatFull, chatWidth]);
  const seenOpenRequest = useRef(store.guppy.openRequest);
  useEffect(() => { if (store.guppy.openRequest > seenOpenRequest.current) { seenOpenRequest.current = store.guppy.openRequest; setGuppyOpen(true); } }, [store.guppy.openRequest]);
  const revealWorkspace = () => { if (fullPage) { setGuppyOpen(false); setChatFull(false); if (view === 'chat') setView(previousMainView.current); } };
  const openReference = ref => {
    if (ref.type === 'task' && tasks.some(task => task.id === ref.id)) { revealWorkspace(); setView('todo'); openDrawer(ref.id); }
    else if (ref.type === 'event' && findEvent(store.eventCalendar, ref.id)) { revealWorkspace(); setView('calendar'); setEvId(ref.id); }
    else if (ref.type === 'email' && store.emailItems.some(item => item.id === ref.id)) { revealWorkspace(); setView('email'); requestAnimationFrame(() => [...document.querySelectorAll('[data-email-id]')].find(el => el.dataset.emailId === ref.id)?.scrollIntoView({ block:'center' })); }
    else showToast('That item is no longer in the current dashboard.');
  };
  const [qaOpen, setQaOpen] = useState(false);       // Today quick-add expanded
  const [todoQaOpen, setTodoQaOpen] = useState(false);
  const listIdsRef = useRef([]);

  const openDrawer = useCallback(id => {
    const t = tasks.find(x => x.id === id);
    if (!t) return;
    setDrawerTask({ ...t });
    setMenu(null);
  }, [tasks]);

  const closeDrawer = useCallback(() => setDrawerTask(null), []);

  useEffect(() => {
    if (!projectsEnabled && view === 'projects') setView('today');
  }, [projectsEnabled, view, setView]);

  // Global keyboard: / add · ↑↓ select · ⏎ open · D done · S snooze · Esc close
  useEffect(() => {
    const onKey = e => {
      const tag = (e.target.tagName || '').toUpperCase();
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        if (fullPage) { setGuppyOpen(false); if(view==='chat')setView(previousMainView.current); return; }
        if (menu) return setMenu(null);
        if (drawerTask) return setDrawerTask(null);
        if (expId) return setExpId(null);
        if (evId) return setEvId(null);
        if (guppyOpen) return setGuppyOpen(false);
        if (qaOpen || todoQaOpen) { setQaOpen(false); setTodoQaOpen(false); }
        return;
      }
      if (typing || fullPage || ['BUTTON','A','SUMMARY'].includes(tag) || e.target.isContentEditable) return;
      if (e.key === '/') {
        e.preventDefault();
        if (view === 'todo') setTodoQaOpen(true);
        else { setView('today'); setQaOpen(true); }
        setTimeout(() => { const el = document.querySelector('[data-cc-qa]'); if (el) el.focus(); }, 60);
        return;
      }
      if (view !== 'today' && view !== 'todo') return;
      const ids = listIdsRef.current || [];
      if (!ids.length) return;
      const idx = ids.indexOf(selId);
      if (e.key === 'ArrowDown') { e.preventDefault(); setSelId(ids[Math.min(ids.length - 1, idx + 1)] || ids[0]); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSelId(ids[Math.max(0, idx - 1)] || ids[0]); return; }
      if (!selId) return;
      if (e.key === 'Enter') { e.preventDefault(); openDrawer(selId); return; }
      if (e.key === 'd' || e.key === 'D') { store.toggleTask(selId); return; }
      if (e.key === 's' || e.key === 'S') { setMenu(m => (m === 'snooze:' + selId ? null : 'snooze:' + selId)); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, drawerTask, expId, evId, guppyOpen, fullPage, qaOpen, todoQaOpen, selId, view, setView, openDrawer, store]);

  const desk = {
    menu, setMenu, selId, setSelId, listIdsRef,
    openDrawer, drawerTask, setDrawerTask, closeDrawer,
    expId, setExpId, evId, setEvId,
    guppyOpen, setGuppyOpen, navCollapsed, setNavCollapsed, revealWorkspace,
    qaOpen, setQaOpen, todoQaOpen, setTodoQaOpen
  };

  useEffect(() => { const reveal = () => { if (fullPage) setGuppyOpen(false); }; window.addEventListener('cc-reveal-workspace',reveal); return () => window.removeEventListener('cc-reveal-workspace',reveal); }, [fullPage]);

  const anyFailed = tasks.some(t => t.syncFailed);
  const outageTitle = outage === 'notion' ? "Can't reach Notion" : "Can't reach Google Calendar";
  const outageSub = outage === 'notion'
    ? `Showing tasks from ${syncedAgo ?? '?'} min ago — edits will queue and retry.`
    : 'Events may be out of date — retrying every few minutes.';

  return (
    <DeskCtx.Provider value={desk}>
      <div ref={shell}
        style={{ display: 'flex', height: '100%', overflow: 'hidden', background: 'var(--paper)', color: 'var(--ink)' }}
        onClick={() => { if (menu) setMenu(null); }}
      >
        <Sidebar anyFailed={anyFailed} />

        <div data-main-workspace hidden={fullPage} style={{ flex: 1, minWidth: 0, overflow: 'hidden', position: 'relative', isolation: 'isolate' }}>
          <div className="cc-scrollbar" data-main-scroll style={{ height: '100%', overflowY: 'auto' }}>
          {outage && (
            <div style={{ position: 'sticky', top: 0, zIndex: 60, display: 'flex', alignItems: 'center', gap: 10, background: 'var(--red-soft)', borderBottom: '1px solid var(--red)', padding: '8px 26px' }}>
              <span style={{ width: 7, height: 7, borderRadius: 99, background: 'var(--red)', flex: 'none' }} />
              <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--red)' }}>{outageTitle}</span>
              <span style={{ fontSize: 12, color: 'var(--soft)' }}>{outageSub}</span>
              <span
                onClick={() => refresh().catch(() => showToast('Still unreachable — retrying automatically'))}
                tabIndex={0}
                style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 800, color: '#fff', background: 'var(--red)', padding: '4px 12px', borderRadius: 6, cursor: 'pointer' }}
              >Retry</span>
            </div>
          )}

          {view === 'today' && <TodayView />}
          {view === 'todo' && <TodoView />}
          {view === 'email' && <EmailSection onOpenTask={openDrawer} />}
          {projectsEnabled && view === 'projects' && <ProjectsView />}
          {view === 'calendar' && <CalendarView />}

          </div>
          {drawerTask && <EditDrawer />}
          {projectsEnabled && expId && <ProjectPopover />}
          {evId && <EventPopover />}
        </div>

          {toast && (
            <div className="app-toast" role="status" aria-live="polite" style={{ position: 'fixed', left: '50%', bottom: 26, transform: 'translateX(-50%)', background: 'var(--toast-bg)', color: 'var(--toast-text)', fontSize: 12.5, fontWeight: 600, padding: '9px 16px', borderRadius: 99, boxShadow: '0 6px 20px var(--shadow-deep)', zIndex: 100, animation: 'toastIn .18s ease', display: 'flex', alignItems: 'center', gap: 12, whiteSpace: 'nowrap' }}>
              <span className="app-toast-message">{toast.msg}</span>
              {toast.actionLabel && (
                <button type="button" className="app-toast-action" onClick={() => { if (toast.action) toast.action(); dismissToast(); }}>{toast.actionLabel}</button>
              )}
            </div>
          )}
        {guppyOpen && <GuppyPanel fullPage={fullPage} dockFits={dockFits} width={Math.min(chatWidth, maxChatWidth)} maxWidth={maxChatWidth} onWidth={setChatWidth} onFull={() => { setChatFull(!fullPage); if (view === 'chat') setView(previousMainView.current); }} onClose={() => { setGuppyOpen(false); if (view === 'chat') setView(previousMainView.current); }} onOpenReference={openReference} />}
      </div>
    </DeskCtx.Provider>
  );
}
