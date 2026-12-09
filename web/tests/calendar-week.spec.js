import { test, expect } from '@playwright/test';
import { buildCalendar } from '../../server/mockData.js';
for(const width of [1360,390,320])test(`Calendar shows both complete weeks and weekend appointments at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});const weeks=buildCalendar();
 const event=(id,title)=>({id,title,startMin:600,endMin:660,location:'Home',agenda:'Weekend calendar fixture',attendees:['You'],join:''});
 weeks.this[5].events=[event('weekend-saturday','Saturday family fixture')];weeks.next[6].events=[event('weekend-sunday','Sunday family fixture')];
 await page.route('**/api/calendar',r=>r.fulfill({json:{weeks,source:'test-fixture'}}));
 const mutations=[];page.on('request',r=>{if(r.method()!=='GET'&&/\/api\/(calendar|tasks)/.test(r.url()))mutations.push(r.url());});
 await page.goto('/');await page.getByLabel('Username',{exact:true}).fill('chris');await page.getByLabel('Password',{exact:true}).fill('browser-test-only');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByRole('button',{name:'Calendar',exact:true}).click();const days=page.locator('[data-calendar-day]');await expect(days).toHaveCount(7);expect(await days.evaluateAll(nodes=>nodes.map(n=>n.dataset.calendarDay))).toEqual(weeks.this.map(d=>d.iso));
 await expect(days.nth(5)).toContainText('Saturday family fixture');await expect(days.nth(6)).toContainText('No timed events.');
 await days.nth(6).evaluate(el=>el.scrollIntoView({block:'center'}));await page.screenshot({path:process.env.TMPDIR+`/calendar-full-week-${width}.png`});
 await page.getByText('Next week',{exact:true}).click();await expect(days).toHaveCount(7);expect(await days.evaluateAll(nodes=>nodes.map(n=>n.dataset.calendarDay))).toEqual(weeks.next.map(d=>d.iso));
 await expect(days.nth(6)).toContainText('Sunday family fixture');await expect(days.nth(5)).toContainText('No timed events.');
 await page.getByText('Sunday family fixture',{exact:true}).click();await expect(page.getByRole('button',{name:'Ask GUPPI about this event',exact:true})).toBeVisible();expect(mutations).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
