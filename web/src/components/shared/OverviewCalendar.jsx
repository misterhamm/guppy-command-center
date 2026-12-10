import React from 'react';
import {useStore} from '../../state/store.jsx';
import {todayEvents,currentAndNext,dayViews} from '../../lib/calendar.js';
import {calendarClockLabel} from '../../lib/calendar-dates.js';
import {CalendarEventCard} from './CalendarAgenda.jsx';
import './calendar.css';
export default function OverviewCalendar({onOpen}){
 const {calendar,todayISO,nowMin,P,setView,calendarLoading:loading,calendarError:error}=useStore();
 const events=todayEvents(calendar,todayISO),{current,next}=currentAndNext(events,nowMin),day=dayViews([{iso:todayISO,events}],todayISO,nowMin,P)[0];
 const hasToday=Object.values(calendar).some(days=>Array.isArray(days)&&days.some(d=>d.iso===todayISO));
 const sub=current?'Now: '+current.title:next?'Next: '+calendarClockLabel(next.startMin):events.some(e=>e.allDay)?'All-day events today':events.length?'No more timed events today':'';
 return <section className="overview-calendar" aria-label="Today's calendar" data-overview-calendar="">
  <div className="overview-calendar-heading"><h2>Calendar</h2><span className="overview-calendar-status">{sub}</span><button type="button" onClick={()=>setView('calendar')}>Week view →</button></div>
  {loading&&!hasToday&&<p className="calendar-notice" role="status">Loading calendar…</p>}
  {error&&<p className="calendar-notice" role="status">Calendar unavailable.{hasToday?' Showing the last loaded events.':' This does not mean today is clear.'}</p>}
  {!loading&&!error&&!hasToday&&<p className="calendar-notice" role="status">Today's calendar has not loaded.</p>}
  {hasToday&&<div className="overview-calendar-events cc-scrollbar">{day.events.length?day.events.map(event=><CalendarEventCard key={event.id} event={event} compact onOpen={()=>onOpen({id:event.id,dayISO:todayISO})}/>):!error&&!loading&&<p className="calendar-empty">No events today.</p>}</div>}
 </section>;
}
