import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { calendarAddDays, calendarMonday } from '../lib/calendar-dates.js';

// Browsing must never replace the default feed used by Overview and Now.
export function useCalendarNavigation({ calendar, todayISO, loading, error, refresh }) {
  const base = calendar.this?.[0]?.iso || calendarMonday(todayISO);
  const [chosen, setChosen] = useState(null);
  const [revision, retry] = useState(0);
  const week = chosen || base;
  const baseline = week === base ? calendar.this :
    week === calendarAddDays(base, 7) ? calendar.next : null;
  const cache = useRef(new Map());
  const [browse, setBrowse] = useState({ week: null, days: [], loading: false, error: false });

  useEffect(() => {
    let alive = true;
    if (baseline) return;
    const hit = cache.current.get(week);
    if (hit && Date.now() - hit.at < 60000) {
      setBrowse({ week, days: hit.days, loading: false, error: false });
      return;
    }
    setBrowse({ week, days: hit?.days || [], loading: true, error: false });
    api.getCalendar(week).then(data => {
      if (!alive) return;
      if (!Array.isArray(data.weeks?.this) || data.weeks.this.length !== 7 ||
          data.weeks.this[0].iso !== week) throw new Error('Calendar returned a different week');
      for (const days of [data.weeks.this, data.weeks.next]) {
        if (!Array.isArray(days) || !days.length) continue;
        cache.current.delete(days[0].iso);
        cache.current.set(days[0].iso, { days, at: Date.now() });
      }
      while (cache.current.size > 8) cache.current.delete(cache.current.keys().next().value);
      setBrowse({ week, days: data.weeks.this, loading: false, error: false });
    }).catch(() => {
      if (alive) setBrowse({ week, days: hit?.days || [], loading: false, error: true });
    });
    return () => { alive = false; };
  }, [week, baseline, calendar, revision]);

  // Keep only bounded, loaded ranges available to event details/reference links.
  const eventCalendar = { ...calendar };
  let index = 0;
  for (const entry of cache.current.values()) eventCalendar['browse' + index++] = entry.days;
  return {
    calendarWeek: week,
    calendarBaseWeek: base,
    setCalendarWeek: useCallback(value => setChosen(value), []),
    calendarWeekDays: baseline || (browse.week === week ? browse.days : []),
    calendarWeekLoading: baseline ? loading : (browse.week !== week || browse.loading),
    calendarWeekError: baseline ? error : (browse.week === week && browse.error),
    eventCalendar,
    retryCalendarWeek: () => {
      if (baseline) return refresh({ silent: true });
      cache.current.delete(week);
      retry(n => n + 1);
    }
  };
}
