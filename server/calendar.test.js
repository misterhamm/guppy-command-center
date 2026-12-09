import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.DASHBOARD_TZ = 'America/Detroit';
const { getCalendar } = await import('./sources/gcal.js');
const { buildCalendar } = await import('./mockData.js');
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
