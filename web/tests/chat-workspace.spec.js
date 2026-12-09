import { test, expect } from '@playwright/test';
async function login(page) { await page.goto('/'); await page.getByLabel('Username',{exact:true}).fill('chris'); await page.getByLabel('Password',{exact:true}).fill('browser-test-only'); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible(); await page.request.post('/api/__test/chat/reset',{headers:{origin:'http://127.0.0.1:8799'}}); }
async function open(page) { const input=page.getByRole('textbox',{name:'Message GUPPI'}); if(!await input.isVisible()) await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click(); await expect(input).toBeEnabled(); return input; }
test('navigation and dock are independent, resizable and remembered without overlay',async({page})=>{
 await page.setViewportSize({width:1360,height:900}); await login(page);
 await page.getByRole('button',{name:'Collapse navigation',exact:true}).click();
 const rail=page.getByRole('complementary',{name:'Navigation'}); expect((await rail.boundingBox()).width).toBeLessThan(100);
 await open(page); const main=page.locator('[data-main-workspace]'),chat=page.getByRole('region',{name:'GUPPI chat'});
 let m=await main.boundingBox(),c=await chat.boundingBox(); expect(m.x+m.width).toBeLessThanOrEqual(c.x+1); expect(m.width).toBeGreaterThanOrEqual(580);
 const resize=page.getByRole('separator',{name:'Resize chat'}); const before=c.width; await resize.focus(); await resize.press('ArrowLeft'); expect((await chat.boundingBox()).width).toBeGreaterThan(before);
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click(); await expect(page.getByRole('button',{name:'Expand navigation',exact:true})).toBeVisible();
 await page.reload(); await expect(page.getByRole('button',{name:'Expand navigation',exact:true})).toBeVisible(); await open(page);
});
for(const width of [1360,1000,820,390,320]) test(`draft and explicit references survive layout and reload at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:800}); await login(page); const input=await open(page);
 await input.fill('private unsent draft'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click(); await open(page); await expect(input).toHaveValue('private unsent draft');
 await page.reload(); await open(page); await expect(input).toHaveValue('private unsent draft');
 expect(await page.evaluate(()=>[...Object.values(localStorage),...Object.values(sessionStorage)].some(v=>v.includes('private unsent draft')))).toBe(false);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click();
 await page.getByRole('button',{name:/^To-do/}).click();
 const tasks=(await (await page.request.get('/api/tasks')).json()).tasks;
 const task=tasks.find(t=>!t.done);
 await page.getByText(task.name,{exact:true}).first().click();
 const ask=page.getByRole('button',{name:'Ask GUPPI about this task',exact:true});
 await expect(ask).toBeVisible(); await ask.click(); await expect(page.locator('.guppy-reference')).toHaveCount(1); await expect(input).toHaveValue('private unsent draft');
 await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.reload(); await open(page); await expect(page.locator('.guppy-reference')).toHaveCount(1);
 await input.fill('reference-context-proof'); await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.getByText('Saved fixture reply: reference-context-proof',{exact:false})).toBeVisible();
 const sent=await (await page.request.get('/api/__test/chat/state')).json(); expect(sent.context.references).toEqual([{type:'task',id:task.id,title:task.name}]);
});
test('failed save is explicit and does not silently lose draft',async({page})=>{
 await login(page); const input=await open(page); await page.route('**/api/guppy/workspace',r=>r.request().method()==='PUT'?r.abort():r.continue());
 await input.fill('keep this private draft'); await expect(page.getByText(/Draft not saved/)).toBeVisible();
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click(); await open(page); await expect(input).toHaveValue('keep this private draft');
});

test('confirmed sends consume saved drafts even when browser draft writes later fail',async({page})=>{
 await login(page); const input=await open(page); await input.fill('consume exactly this draft'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.route('**/api/guppy/workspace',r=>r.request().method()==='PUT'?r.abort():r.continue());
 await page.getByRole('button',{name:'Send',exact:true}).click(); await expect(input).toBeEmpty();
 const deviceId=await page.evaluate(()=>localStorage.getItem('cc-workspace-device'));
 expect((await (await page.request.get('/api/guppy/workspace?deviceId='+deviceId)).json()).text).toBe('');
 await page.reload(); await open(page); await expect(input).toBeEmpty();
});
test('typing the next draft during a submission does not erase it',async({page})=>{
 await login(page); const input=await open(page); await input.fill('first submitted draft'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 let release, arrived; const gate=new Promise(resolve=>release=resolve), arrival=new Promise(resolve=>arrived=resolve);
 await page.route('**/api/guppy/chat',async route=>{if(route.request().method()==='POST'){arrived();await gate;}await route.continue();});
 await page.getByRole('button',{name:'Send',exact:true}).click(); await arrival; await input.fill('second draft stays'); release();
 await expect(page.getByText('Saved fixture reply: first submitted draft',{exact:false})).toBeVisible(); await expect(input).toHaveValue('second draft stays'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.reload(); await open(page); await expect(input).toHaveValue('second draft stays');
});
test('two tabs never silently overwrite each other’s draft',async({page,context})=>{
 await login(page); const first=await open(page); const other=await context.newPage(); await other.goto('/'); const second=await open(other);
 await first.fill('draft from first tab'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await second.fill('draft from second tab'); await expect(other.getByText(/Another tab changed this draft/)).toBeVisible(); await expect(second).toHaveValue('draft from second tab');
 const deviceId=await page.evaluate(()=>localStorage.getItem('cc-workspace-device'));
 expect((await (await page.request.get('/api/guppy/workspace?deviceId='+deviceId)).json()).text).toBe('draft from first tab');
 other.once('dialog',d=>d.accept()); await other.getByRole('button',{name:'Load saved draft',exact:true}).click(); await expect(second).toHaveValue('draft from first tab');
});
test('reading an older answer survives new replies, closing chat, and reload',async({page})=>{
 await page.setViewportSize({width:1360,height:900}); await login(page);
 const messages=Array.from({length:60},(_,i)=>({id:'reading-'+i,mine:false,text:'Reading fixture '+i+'\n'+('A deliberately long fixture paragraph. '.repeat(12))}));
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages}}); await open(page);
 const log=page.getByRole('log',{name:'Conversation with GUPPI'}); await log.evaluate(el=>{el.scrollTop=0;}); await expect(page.getByRole('button',{name:'Jump to latest ↓',exact:true})).toBeVisible();
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages:[...messages,{id:'reading-new',mine:false,text:'New reply should not steal your place'}]}});
 await expect.poll(()=>log.evaluate(el=>el.scrollTop)).toBeLessThan(3);
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click(); await open(page); await expect.poll(()=>log.evaluate(el=>el.scrollTop)).toBeLessThan(3);
 await page.reload(); await open(page); await expect.poll(()=>log.evaluate(el=>el.scrollTop)).toBeLessThan(3);
 await page.getByRole('button',{name:'Jump to latest ↓',exact:true}).click(); await expect(page.getByText('New reply should not steal your place',{exact:false})).toBeVisible();
});
test('email references stay explicit and response links navigate without executing HTML',async({page})=>{
 await page.route('**/api/email-review',r=>r.fulfill({json:{source:'test-fixture',reviewedAt:new Date().toISOString(),pending:false,items:[{id:'queue:reference-email',bucket:'read',title:'Reference email fixture',reason:'Explicit reference fixture',sources:[]}]}}));
 await login(page); await page.getByRole('button',{name:'Email',exact:true}).click(); await page.getByRole('button',{name:'Ask GUPPI about this email',exact:true}).click();
 await expect(page.locator('.guppy-reference')).toHaveCount(1); await expect(page.locator('.guppy-reference')).toContainText('Reference email fixture');
 await page.getByRole('button',{name:'To-do',exact:true}).click(); await expect(page.locator('.guppy-reference')).toContainText('Reference email fixture');
 const messages=[{id:'linked-reply',mine:false,text:'Open [that email](#ref/email/queue%3Areference-email) or [unsafe](javascript:alert(1)). <img src=x onerror="window.chatXss=true">'}];
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages}});
 await page.getByRole('button',{name:'that email',exact:true}).click(); await expect(page.getByRole('heading',{name:'Reference email fixture',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>window.chatXss)).toBeUndefined(); await expect(page.locator('.guppy-message img')).toHaveCount(0); await expect(page.locator('.guppy-message a[href^="javascript:"]')).toHaveCount(0);
});

test('compact utility menu remains usable in a short desktop window',async({page})=>{
 await page.setViewportSize({width:1360,height:420}); await login(page); await page.getByRole('button',{name:'Collapse navigation',exact:true}).click();
 await page.getByLabel('Utilities',{exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible(); await page.getByRole('button',{name:'Change password',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeVisible(); await page.getByRole('button',{name:'Cancel',exact:true}).click();
});
test('workspace visual verification fixtures',async({page})=>{
 await page.setViewportSize({width:1360,height:900}); await login(page); await page.getByRole('button',{name:'Collapse navigation',exact:true}).click(); await open(page);
 await page.screenshot({path:process.env.TMPDIR+'/chat-integrated-desktop.png'});
 await page.setViewportSize({width:390,height:800}); await open(page); await page.screenshot({path:process.env.TMPDIR+'/chat-integrated-mobile.png'});
 const input=page.getByRole('textbox',{name:'Message GUPPI'}); await input.fill('Mobile reference fixture'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.setViewportSize({width:320,height:420}); const send=page.getByRole('button',{name:'Send',exact:true});
 expect(await send.evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===el;})).toBe(true);
 await page.screenshot({path:process.env.TMPDIR+'/chat-integrated-small.png'});
});

for(const width of [1360,390]) test(`calendar event references reopen their original event at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900}); await login(page);
 const calendar=(await (await page.request.get('/api/calendar')).json()).weeks;
 const event=calendar.this.flatMap(day=>day.events).find(ev=>ev.title!=='Standup');
 await page.getByRole('button',{name:'Calendar',exact:true}).click(); await page.getByText(event.title,{exact:true}).last().click();
 await page.getByRole('button',{name:'Ask GUPPI about this event',exact:true}).click(); await expect(page.locator('.guppy-reference')).toContainText(event.title);
 await page.locator('.guppy-reference').getByRole('button',{name:event.title,exact:true}).click();
 await expect(page.getByRole('button',{name:'Ask GUPPI about this event',exact:true})).toBeVisible();
});
test('hidden full-page workspace cannot receive task-completion shortcuts',async({page})=>{
 await page.setViewportSize({width:1000,height:900}); await login(page); await open(page);
 let writes=0; page.on('request',req=>{if(req.method()!=='GET'&&/\/api\/tasks/.test(req.url()))writes++;});
 await page.getByRole('region',{name:'GUPPI chat'}).click({position:{x:30,y:200}}); await page.keyboard.press('d'); await page.keyboard.press('ArrowDown'); expect(writes).toBe(0);
});

test('unavailable references show feedback even in full-page chat',async({page})=>{
 await page.setViewportSize({width:1000,height:900}); await login(page); await open(page);
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages:[{id:'gone',mine:false,text:'[Unavailable item](#ref/email/no-longer-present)'}]}});
 await page.getByRole('button',{name:'Unavailable item',exact:true}).click(); await expect(page.getByText('That item is no longer in the current dashboard.',{exact:true})).toBeVisible();
});

test('an open conversation stays open across desktop and mobile layout transitions',async({page})=>{
 await page.setViewportSize({width:1360,height:900}); await login(page); await page.getByRole('button',{name:'Email',exact:true}).click(); const input=await open(page); await input.fill('resize keeps this draft'); await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 for(const width of [1000,820,390,1360]){await page.setViewportSize({width,height:850});await expect(input).toBeVisible();await expect(input).toHaveValue('resize keeps this draft');}
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click(); await expect(page.getByRole('region',{name:'Email review',exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:850}); await expect(input).toHaveCount(0);
});
