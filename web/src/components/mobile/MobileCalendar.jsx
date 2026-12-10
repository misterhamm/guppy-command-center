import React from 'react';
import {useMob} from './MobileApp.jsx';
import MobileScroll from './MobileScroll.jsx';
import CalendarToolbar from '../shared/CalendarToolbar.jsx';
import CalendarAgenda from '../shared/CalendarAgenda.jsx';
export default function MobileCalendar(){const {push}=useMob();return <MobileScroll style={{padding:0}}><div className="calendar-page"><CalendarToolbar onAddTask={()=>push({type:'qa'})}/><CalendarAgenda onOpen={event=>push({type:'event',...event})}/></div></MobileScroll>;}
