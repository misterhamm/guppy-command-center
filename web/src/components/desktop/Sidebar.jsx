import React from 'react';
import { useStore } from '../../state/store.jsx';
import { useDesk } from './DesktopApp.jsx';
import { taskCounts } from '../../lib/selectors.js';
import { todayEvents, nowBar } from '../../lib/calendar.js';
import { SignOutButton, ChangePasswordButton } from '../../state/auth.jsx';
import { NavIcon } from '../shared/NavIcon.jsx';

export default function Sidebar({ anyFailed }) {
  const { view, setView, tasks, projects, calendar, todayISO, nowMin, outage, syncedAgo, refresh, theme, setTheme, showToast, textScale, cycleTextScale, projectsEnabled, guppy } = useStore();
  const { setMenu, setSelId, setEvId, navCollapsed, setNavCollapsed, guppyOpen, revealWorkspace } = useDesk();
  const { open, attention } = taskCounts(tasks, todayISO);
  const now = nowBar(todayEvents(calendar, todayISO), nowMin), nowEvent = now.current || now.next || now.allDay;
  const nav = [{label:'Overview',view:'today',count:attention},{label:'To-do',view:'todo',count:open.length},...(projectsEnabled?[{label:'Projects',view:'projects',count:projects.length}]:[]),{label:'Calendar',view:'calendar'},{label:'Email',view:'email'}];
  const syncLabel = outage === 'notion' ? 'Notion unreachable' : outage === 'gcal' ? 'Calendar unreachable' : anyFailed ? 'Changes not synced' : syncedAgo == null ? 'Syncing…' : `Synced ${syncedAgo} min ago`;
  const tools = <>
    <button type="button" onClick={() => refresh().catch(() => showToast('Refresh failed. Still showing cached data.'))}>↻ Refresh now</button>
    <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀ Light mode' : '☾ Dark mode'}</button>
    <button type="button" onClick={cycleTextScale}>Aa Text size · {Math.round(textScale * 100)}%</button>
    <ChangePasswordButton/><SignOutButton/>
  </>;
  return <aside className={`desktop-nav cc-scrollbar${navCollapsed ? ' is-collapsed' : ''}`} aria-label="Navigation">
    <header className="nav-brand"><img src="/guppy.jpg" alt=""/>{!navCollapsed && <strong>Command Center</strong>}</header>
    <button type="button" className="nav-toggle" aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'} aria-expanded={!navCollapsed} onClick={() => setNavCollapsed(!navCollapsed)} title={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}><NavIcon name={navCollapsed ? 'expand' : 'collapse'}/>{!navCollapsed && <span>Collapse</span>}</button>
    <nav aria-label="Dashboard views">{nav.map(n => <button type="button" key={n.view} aria-label={n.label} title={navCollapsed ? n.label : undefined} aria-current={view === n.view ? 'page' : undefined} onClick={() => { revealWorkspace(); setView(n.view); setMenu(null); setSelId(null); }}><NavIcon name={n.view}/><span className="nav-label">{n.label}</span>{n.count !== undefined && <span className="nav-count">{n.count}</span>}</button>)}
      <button type="button" aria-label="Open GUPPI chat" title="Chat with GUPPI" aria-pressed={guppyOpen} onClick={() => guppy.openChat()}><NavIcon name="chat"/><span className="nav-label">Chat</span>{guppy.running && <span className="nav-running" aria-label="GUPPI is working"/>}</button>
    </nav>
    <div className="nav-utilities">
      {nowEvent && <button type="button" className="nav-event" title={`${now.kicker}: ${now.title} · ${now.sub}`} aria-label={`Open event: ${now.title}`} onClick={() => setEvId({id:nowEvent.id,dayISO:todayISO})}><NavIcon name="calendar"/>{!navCollapsed && <span><small>{now.kicker}</small><strong>{now.title}</strong><small>{now.sub}</small></span>}</button>}
      <div className={`nav-sync${anyFailed || outage ? ' has-error' : ''}`} role="status" title={syncLabel}><span className="nav-sync-dot"/><span className={navCollapsed ? 'guppy-sr-only' : ''}>{syncLabel}</span></div>
      {navCollapsed ? <details className="nav-tools"><summary aria-label="Utilities" title="Utilities"><NavIcon name="settings"/></summary><div className="nav-tools-menu">{tools}</div></details> : <div className="nav-tools-expanded">{tools}</div>}
    </div>
  </aside>;
}
