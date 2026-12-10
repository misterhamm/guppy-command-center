import React,{useState} from 'react';
import {useStore} from '../../state/store.jsx';
import {calendarAddDays,calendarMonday,calendarRangeLabel} from '../../lib/calendar-dates.js';
import './calendar.css';
export default function CalendarToolbar({onAddTask}){
 const {calendarWeek:week,calendarBaseWeek:base,setCalendarWeek}=useStore();const [picked,setPicked]=useState('');
 const choose=date=>{setCalendarWeek(date);};
 return <div className="calendar-toolbar" aria-label="Calendar navigation">
  <div className="calendar-week-controls"><button type="button" aria-label="Previous week" title="Previous week" disabled={calendarAddDays(week,-7)<'1900-01-01'} onClick={()=>choose(calendarAddDays(week,-7))}>←</button><div className="calendar-week-label" aria-live="polite">{calendarRangeLabel(week,calendarAddDays(week,6))}</div><button type="button" aria-label="Following week" title="Following week" disabled={calendarAddDays(week,7)>'2200-12-31'} onClick={()=>choose(calendarAddDays(week,7))}>→</button></div>
  <div className="calendar-jumps"><button type="button" aria-pressed={week===base} onClick={()=>choose(base)}>This week</button><button type="button" aria-pressed={week===calendarAddDays(base,7)} onClick={()=>choose(calendarAddDays(base,7))}>Next week</button>{onAddTask&&<button type="button" aria-label="Add task" onClick={onAddTask}>+ Task</button>}<label>Go to date<input aria-label="Go to date" type="date" min="1900-01-01" max="2200-12-31" value={picked&&calendarMonday(picked)===week?picked:week} onChange={e=>{const value=e.currentTarget.value;setPicked(value);if(value&&e.currentTarget.validity.valid)choose(calendarMonday(value));}}/></label></div>
 </div>;
}
