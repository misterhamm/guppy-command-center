import React from 'react';
import {useDesk} from './DesktopApp.jsx';
import {GCAL_URL} from '../../lib/logic.js';
import CalendarToolbar from '../shared/CalendarToolbar.jsx';
import CalendarAgenda from '../shared/CalendarAgenda.jsx';
export default function CalendarView(){const {setEvId}=useDesk();return <div className="calendar-page"><header className="calendar-page-heading"><h1>Calendar</h1><p>Google Calendar · read-only · open an event for details</p><a href={GCAL_URL} target="_blank" rel="noreferrer">Open Google Calendar ↗</a></header><CalendarToolbar/><CalendarAgenda onOpen={setEvId}/></div>;}
