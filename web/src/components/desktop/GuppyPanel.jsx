import React, { useRef } from 'react';
import { useStore } from '../../state/store.jsx';
import { useDesk } from './DesktopApp.jsx';
import GuppyConversation from '../shared/GuppyConversation.jsx';

export default function GuppyPanel() {
  const { tasks } = useStore();
  const { guppyOpen, setGuppyOpen, selId, drawerTask } = useDesk();
  const opener = useRef(null);
  const selectedTask = tasks.find(task => task.id === (drawerTask?.id || drawerTask || selId));
  const close = () => { setGuppyOpen(false); requestAnimationFrame(() => opener.current?.focus()); };
  return <>
    {guppyOpen && <section className="guppy-panel" role="region" aria-label="GUPPI chat" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <header className="guppy-header"><img src="/guppy.jpg" alt="" /><div><strong>GUPPI</strong><span>Tasks, calendar, and everything else</span></div><button type="button" aria-label="Close GUPPI chat" onClick={close}>✕</button></header>
      <GuppyConversation selectedTask={selectedTask} />
    </section>}
    <button type="button" ref={opener} className="guppy-bubble hover-scale" aria-label="Open GUPPI chat" aria-expanded={guppyOpen} onClick={event => { event.stopPropagation(); guppyOpen ? close() : setGuppyOpen(true); }}><img src="/guppy.jpg" alt="" /></button>
  </>;
}
