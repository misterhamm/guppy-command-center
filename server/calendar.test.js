import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DASHBOARD_TZ = 'America/Detroit';
const { getCalendar } = await import('./sources/gcal.js');
const { buildCalendar } = await import('./mockData.js');
const {calendarWeekStart,trimCalendarCache}=await import('./calendar-range.js');
async function fixture(t, now, pages) {
 t.mock.timers.enable({apis:['Date'],now:Date.parse(now)});
 const dir=await mkdtemp(path.join(tmpdir(),'cc-calendar-')); t.after(()=>rm(dir,{recursive:true,force:true}));
 const oldPath=process.env.GOOGLE_TOKEN_PATH,oldId=process.env.GOOGLE_CALENDAR_ID;
 process.env.GOOGLE_TOKEN_PATH=path.join(dir,'token.json');process.env.GOOGLE_CALENDAR_ID='calendar-fixture@example.com';
 t.after(()=>{if(oldPath===undefined)delete process.env.GOOGLE_TOKEN_PATH;else process.env.GOOGLE_TOKEN_PATH=oldPath;if(oldId===undefined)delete process.env.GOOGLE_CALENDAR_ID;else process.env.GOOGLE_CALENDAR_ID=oldId;});
 await writeFile(process.env.GOOGLE_TOKEN_PATH,JSON.stringify({access_token:'fixture-only-not-real',expires_at:'2050-01-01T00:00:00Z'}));
 const calls=[];t.mock.method(globalThis,'fetch',async url=>{const parsed=new URL(String(url));calls.push(parsed);return Response.json(pages[parsed.searchParams.get('pageToken')||'first']||{items:[]});});return calls;
}
const timed=(id,start,end)=>({id,summary:id,status:'confirmed',start:{dateTime:start},end:{dateTime:end}});
test('both weeks contain Monday through Sunday and the full primary-calendar request range',async t=>{
 const calls=await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[timed('monday-before-dawn','2026-12-07T00:01:00-05:00','2026-12-07T00:30:00-05:00'),timed('saturday-family','2026-12-12T09:00:00-05:00','2026-12-12T10:00:00-05:00'),timed('last-sunday-evening','2026-12-20T23:00:00-05:00','2026-12-20T23:59:00-05:00')]}});
 const weeks=await getCalendar();assert.equal(weeks.this.length,7);assert.equal(weeks.next.length,7);assert.equal(weeks.this[0].iso,'2026-12-07');assert.equal(weeks.next[6].iso,'2026-12-20');
 assert.equal(calls[0].searchParams.get('timeMin'),'2026-12-07T05:00:00.000Z');assert.equal(calls[0].searchParams.get('timeMax'),'2026-12-21T05:00:00.000Z');
 assert.equal(weeks.this[0].events[0].id,'monday-before-dawn');assert.equal(weeks.this[5].events[0].id,'saturday-family');assert.equal(weeks.next[6].events[0].id,'last-sunday-evening');assert.equal(weeks.next[6].events[0].startMin,1380);
 const mock=buildCalendar();assert.equal(mock.this.length,7);assert.equal(mock.next.length,7);
});
for(const [now,min,max] of [['2026-03-02T12:00:00Z','2026-03-02T05:00:00.000Z','2026-03-16T04:00:00.000Z'],['2026-10-26T12:00:00Z','2026-10-26T04:00:00.000Z','2026-11-09T05:00:00.000Z']])test('full-week boundaries respect daylight saving time: '+now,async t=>{
 const calls=await fixture(t,now,{first:{items:[]}});await getCalendar();assert.equal(calls[0].searchParams.get('timeMin'),min);assert.equal(calls[0].searchParams.get('timeMax'),max);
});
test('later pages retain weekend events instead of silently truncating a busy fortnight',async t=>{
 const calls=await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[],nextPageToken:'next-fixture-page'},'next-fixture-page':{items:[timed('paged-sunday','2026-12-20T19:00:00-05:00','2026-12-20T20:00:00-05:00')]}});
 const weeks=await getCalendar();assert.equal(calls.length,2);assert.equal(weeks.next[6].events[0].id,'paged-sunday');
});
test('repeated page tokens fail rather than returning a misleading partial week',async t=>{
 await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[],nextPageToken:'repeat'},repeat:{items:[],nextPageToken:'repeat'}});await assert.rejects(getCalendar(),/page token/i);
});

test('range validation refuses malformed selectors and cache pruning leaves unrelated entries untouched',()=>{
 for(const value of [null,{},['2026-12-07','2026-12-14'],'2026-2-02','2201-01-05'])assert.throws(()=>calendarWeekStart(value),e=>e.status===400);
 const cache=new Map([['tasks',{private:'fixture'}],['projects',{}],...Array.from({length:20},(_,i)=>['calendar:'+i,{}])]);trimCalendarCache(cache);assert.equal(cache.size,18);assert.equal(cache.has('tasks'),true);assert.equal(cache.has('calendar:0'),false);assert.equal(cache.has('calendar:19'),true);
});
const allDay=(id,start,end)=>({id,summary:id,status:'confirmed',start:{date:start},end:{date:end}});
test('zero-duration appointments remain on their actual date without invented duration',async t=>{
 await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[timed('point','2026-12-12T09:00:00-05:00','2026-12-12T09:00:00-05:00'),timed('midnight-point','2026-12-13T00:00:00-05:00','2026-12-13T00:00:00-05:00')]}});
 const w=await getCalendar();const point=w.this[5].events[0],midnight=w.this[6].events[0];assert.equal(point.id,'point');assert.equal(point.instant,true);assert.equal(point.startAt,point.endAt);assert.equal(point.startMin,point.endMin);assert.equal(midnight.id,'midnight-point');assert.equal(midnight.startMin,0);assert.equal(midnight.endMin,0);assert.equal(midnight.startDate,midnight.endDate);
});
test('all-day and timed multi-day events are sliced with original IDs and exclusive ends',async t=>{
 await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[allDay('trip','2026-12-11','2026-12-14'),timed('overnight','2026-12-12T23:30:00-05:00','2026-12-13T01:30:00-05:00'),timed('midnight-end','2026-12-11T22:00:00-05:00','2026-12-12T00:00:00-05:00'),allDay('single-day','2026-12-12','2026-12-13')]}});
 const weeks=await getCalendar(),days=[...weeks.this,...weeks.next],trip=days.flatMap(d=>d.events.filter(e=>e.id==='trip'));
 assert.equal(trip.length,3);assert.deepEqual(trip.map(e=>e.dayISO),['2026-12-11','2026-12-12','2026-12-13']);assert.ok(trip.every(e=>e.allDay&&e.startDate==='2026-12-11'&&e.endDate==='2026-12-13'&&e.startMin===0&&e.endMin===1440));
 assert.equal(weeks.this[5].events[0].allDay,true);assert.equal(days.flatMap(d=>d.events.filter(e=>e.id==='midnight-end')).length,1);assert.equal(days.flatMap(d=>d.events.filter(e=>e.id==='single-day')).length,1);
 const saturday=weeks.this[5].events.find(e=>e.id==='overnight'),sunday=weeks.this[6].events.find(e=>e.id==='overnight');assert.equal(saturday.startMin,1410);assert.equal(saturday.endMin,1440);assert.equal(saturday.continuesAfter,true);assert.equal(sunday.startMin,0);assert.equal(sunday.endMin,90);assert.equal(sunday.continuesBefore,true);assert.equal(saturday.startAt,'2026-12-13T04:30:00.000Z');assert.equal(sunday.startAt,saturday.startAt);assert.equal(sunday.endAt,'2026-12-13T06:30:00.000Z');
});
test('long and overlapping events appear on query-edge dates without unbounded expansion',async t=>{
 await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[allDay('long-span','2026-01-01','2027-01-01'),timed('started-before','2026-12-06T22:00:00-05:00','2026-12-07T02:00:00-05:00'),timed('ends-after','2026-12-20T22:00:00-05:00','2026-12-21T02:00:00-05:00')]}});
 const weeks=await getCalendar(),days=[...weeks.this,...weeks.next];assert.equal(days.flatMap(d=>d.events.filter(e=>e.id==='long-span')).length,14);assert.equal(weeks.this[0].events.find(e=>e.id==='started-before').endMin,120);assert.equal(weeks.next[6].events.find(e=>e.id==='ends-after').endMin,1440);
});
test('all-day dates remain date-only across a daylight-saving transition',async t=>{
 await fixture(t,'2026-03-02T12:00:00Z',{first:{items:[allDay('dst-trip','2026-03-07','2026-03-10')]}});const w=await getCalendar();assert.deepEqual([...w.this,...w.next].flatMap(d=>d.events.filter(e=>e.id==='dst-trip').map(()=>d.iso)),['2026-03-07','2026-03-08','2026-03-09']);
});
test('an explicit Monday selects a future fortnight without changing the default calendar',async t=>{
 const calls=await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[]}});const future=await getCalendar('2027-01-04');assert.equal(future.this[0].iso,'2027-01-04');assert.equal(future.next[6].iso,'2027-01-17');assert.equal(calls[0].searchParams.get('timeMin'),'2027-01-04T05:00:00.000Z');assert.equal((await getCalendar()).this[0].iso,'2026-12-07');
});
test('invalid, non-Monday and duplicate range selectors are refused before any provider request',async t=>{
 const calls=await fixture(t,'2026-12-09T17:00:00Z',{first:{items:[]}});for(const value of ['2026-12-08','2026-02-30','../../bad','', ['2026-12-07'],'1000-01-06'])await assert.rejects(getCalendar(value),e=>e.status===400);assert.equal(calls.length,0);
});
