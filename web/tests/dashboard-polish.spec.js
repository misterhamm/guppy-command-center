import { test, expect } from '@playwright/test';
// Headless Chromium hides scrollbar painting by default; exercise the actual chrome.
test.use({launchOptions:{ignoreDefaultArgs:['--hide-scrollbars']}});
const origin='http://127.0.0.1:8799';
const item={id:'queue:current',title:'Current email fixture',bucket:'read',reason:'Review fixture',sources:[{url:'https://mail.google.com/mail/?authuser=test%40example.com#all/abc'}]};
async function setup(page,{partial=false,empty=false}={}){
 let items=[item],actions=empty?[]:Array.from({length:10},(_,i)=>({operationId:String(i).repeat(64),itemId:'queue:old-'+i,title:i===0?'Needs review fixture':'Archived fixture '+i,completed:true,status:partial&&i===0?'partial':'archived',archivedCount:1,skippedCount:0,restoredCount:0,canUndo:true,canRetry:partial&&i===0,error:partial&&i===0?'One source could not be confirmed.':'',updatedAt:new Date().toISOString()}));
 const calls=[];
 await page.route('**/api/email-review',r=>r.fulfill({json:{source:'test-fixture',reviewedAt:new Date().toISOString(),items}}));
 await page.route('**/api/email-review/archive-actions',r=>r.fulfill({json:{actions}}));
 await page.route('**/api/email-review/archive',r=>{calls.push('archive');items=[];const archiveAction={operationId:'f'.repeat(64),itemId:item.id,title:item.title,completed:true,status:'archived',archivedCount:1,skippedCount:0,canUndo:true,canRetry:false,updatedAt:new Date().toISOString()};actions=[archiveAction,...actions].slice(0,10);return r.fulfill({json:{ok:true,id:item.id,kind:'queue',archiveAction}});});
 await page.route('**/api/email-review/archive/*/undo',r=>{calls.push('undo');const operationId=r.request().url().split('/').at(-2),action=actions.find(a=>a.operationId===operationId);const archiveAction={...action,status:'undone',archivedCount:0,restoredCount:1,canUndo:false,canRetry:false,error:''};actions=actions.map(a=>a.operationId===operationId?archiveAction:a);return r.fulfill({json:{archiveAction}});});
 await page.route('**/api/email-review/archive/*/retry',r=>{calls.push('retry');const action=actions[0],archiveAction={...action,status:'archived',canRetry:false,error:''};actions=[archiveAction,...actions.slice(1)];return r.fulfill({json:{ok:true,id:action.itemId,kind:'queue',archiveAction}});});
 await page.goto('/');await page.getByLabel('Username',{exact:true}).fill('chris');await page.getByLabel('Password',{exact:true}).fill('browser-test-only');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('region',{name:'Important email',exact:true}).locator('article')).toHaveCount(1);await page.request.post('/api/__test/chat/reset',{headers:{origin}});return calls;
}
for(const width of [1360,390,320])test(`archive history stays off Overview and at the bottom of Email at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});await setup(page);
 await expect(page.locator('.email-archive-history')).toHaveCount(0);await expect(page.getByText('Archived fixture 1',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Email',exact:true}).click();const history=page.locator('.email-archive-history');await expect(history).toHaveCount(1);await expect(history).not.toHaveAttribute('open','');
 expect(await page.locator('.email-full').evaluate(el=>el.lastElementChild.classList.contains('email-archive-history'))).toBe(true);
 await history.locator('summary').click();await expect(history.getByRole('button',{name:'Undo archive',exact:true})).toHaveCount(10);
});
test('success notification times out but durable Undo remains at bottom of Email',async({page})=>{
 await page.clock.install();const calls=await setup(page,{empty:true});await page.getByRole('button',{name:'Complete and archive: Current email fixture',exact:true}).click();
 const toast=page.locator('.app-toast');await expect(toast).toContainText('archived');await expect(toast.getByRole('button',{name:'Undo archive',exact:true})).toBeVisible();
 await page.clock.fastForward(8100);await expect(toast).toHaveCount(0);await expect(page.locator('.email-archive-history')).toHaveCount(0);
 await page.getByRole('button',{name:'Email',exact:true}).click();await page.locator('.email-archive-history > summary').click();await page.getByRole('region',{name:'Recent archive actions',exact:true}).getByRole('button',{name:'Undo archive',exact:true}).click();expect(calls).toEqual(['archive','undo']);
});
test('partial archive uses a persistent compact notice with a direct link to recovery',async({page})=>{
 await page.clock.install();const calls=await setup(page,{partial:true});const notice=page.getByRole('status').filter({hasText:'Archive needs attention'});
 await expect(notice).toBeVisible();await expect(page.locator('.email-archive-history')).toHaveCount(0);await page.clock.fastForward(9000);await expect(notice).toBeVisible();
 await notice.getByRole('button',{name:'Review archive actions',exact:true}).click();const history=page.getByRole('region',{name:'Recent archive actions',exact:true});await expect(history).toBeVisible();await history.getByRole('button',{name:'Retry archive',exact:true}).click();await expect(notice).toHaveCount(0);expect(calls).toEqual(['retry']);
});
for(const textScale of [1,1.2])test(`collapsed rail controls are square and center their icons at scale ${textScale}`,async({page})=>{
 await page.setViewportSize({width:1360,height:620});await page.addInitScript(scale=>localStorage.setItem('cc-text-scale',String(scale)),textScale);await setup(page);await page.getByRole('button',{name:'Collapse navigation',exact:true}).click();
 await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();await page.getByRole('textbox',{name:'Message GUPPI'}).fill('request-approval');await page.getByRole('button',{name:'Send',exact:true}).click();await expect(page.getByRole('region',{name:'Action approval',exact:true})).toBeVisible();
 const buttons=page.locator('.is-collapsed > .nav-toggle, .is-collapsed nav > button, .is-collapsed .nav-event, .is-collapsed .nav-tools > summary');
 const metrics=await buttons.evaluateAll(nodes=>nodes.map(el=>{const b=el.getBoundingClientRect(),i=el.querySelector('svg').getBoundingClientRect();return{width:b.width,height:b.height,dx:Math.abs(b.x+b.width/2-i.x-i.width/2),dy:Math.abs(b.y+b.height/2-i.y-i.height/2)};}));
 for(const metric of metrics){expect(Math.abs(metric.width-metric.height)).toBeLessThan(1);expect(metric.dx).toBeLessThan(1);expect(metric.dy).toBeLessThan(1);}
 await page.screenshot({path:process.env.TMPDIR+`/square-rail-${textScale}.png`});
});
test('main and chat use narrow themed scrollbars and scroll independently',async({page})=>{
 await page.setViewportSize({width:1360,height:620});await setup(page);await page.request.post('/api/__test/chat/reset',{headers:{origin}});await page.request.post('/api/__test/chat/seed',{headers:{origin},data:{messages:Array.from({length:30},(_,i)=>({id:'scroll-'+i,mine:false,text:'Scroll fixture '+i+'\n'+('Long example text. '.repeat(20))}))}});
 await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();await expect(page.locator('.guppy-message')).toHaveCount(30);
 const main=page.locator('[data-main-scroll]'),chat=page.locator('.guppy-transcript');
 for(const area of [main,chat]){const style=await area.evaluate(el=>({width:getComputedStyle(el,'::-webkit-scrollbar').width,color:getComputedStyle(el,'::-webkit-scrollbar-thumb').backgroundColor}));expect(style.width).toBe('8px');expect(style.color).not.toBe('rgba(0, 0, 0, 0)');}
 const initialChat=await chat.evaluate(el=>el.scrollTop);await main.evaluate(el=>{el.scrollTop=100;});expect(await main.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);expect(await chat.evaluate(el=>el.scrollTop)).toBe(initialChat);
 const initialMain=await main.evaluate(el=>el.scrollTop);await chat.evaluate(el=>{el.scrollTop=50;});expect(await main.evaluate(el=>el.scrollTop)).toBe(initialMain);
 await page.screenshot({path:process.env.TMPDIR+'/themed-scrollbars.png'});
});
