import React from 'react';
import {useStore} from '../../state/store.jsx';
import {dayViews} from '../../lib/calendar.js';
import './calendar.css';
export function CalendarEventCard({event,onOpen,compact=false}){
 return <article className={'calendar-event'+(compact?' calendar-event-compact':'')} style={{background:event.bg,opacity:event.opacity,borderLeftColor:event.rail}} data-calendar-event={event.id}>
  <button type="button" className="calendar-event-open" aria-label={'Open event: '+event.title} onClick={onOpen}>
   <span className="calendar-event-time" style={{color:event.timeColor}}>{event.time}</span><span className="calendar-event-body"><span className="calendar-event-title" style={{color:event.titleColor}}>{event.displayTitle}</span>{event.rangeLabel&&<span className="calendar-event-note">{event.rangeLabel}</span>}<span className="calendar-event-location">{event.locLabel}</span></span>
   {event.hasTag&&<span className="calendar-event-tag" style={{color:event.tagColor,background:event.tagBg}}>{event.tag}</span>}
  </button>{event.hasJoin&&<a className="calendar-event-join" href={event.joinUrl} target="_blank" rel="noreferrer">Join {event.join} ↗</a>}
 </article>;
}
export default function CalendarAgenda({onOpen}){
 const {calendarWeekDays:raw,calendarWeekLoading:loading,calendarWeekError:error,retryCalendarWeek,todayISO,nowMin,P}=useStore();const days=dayViews(raw,todayISO,nowMin,P);
 return <div className="calendar-agenda" aria-busy={loading}>
  {loading&&<p role="status" className="calendar-notice">Loading calendar…</p>}
  {error&&<div role="status" className="calendar-notice">Calendar unavailable.{raw.length?' Showing the last loaded events; they may be out of date.':' This does not mean the week is clear.'} <button type="button" onClick={retryCalendarWeek}>Retry calendar</button></div>}
  {!loading&&!error&&!days.length&&<p role="status" className="calendar-notice">Calendar data unavailable.</p>}
  {days.map(day=><section className={'calendar-day'+(day.empty?' calendar-day-empty':'')} data-calendar-day={day.iso} aria-label={day.label} key={day.iso}><h2 className="calendar-day-heading" style={{color:day.labelColor}}>{day.label}{day.isToday&&<span className="calendar-today">TODAY</span>}</h2><div className="calendar-day-events">{day.empty?<p className="calendar-empty">No events.</p>:day.events.map(event=><CalendarEventCard key={event.id} event={event} onOpen={()=>onOpen({id:event.id,dayISO:day.iso})}/>)}</div></section>)}
 </div>;
}
