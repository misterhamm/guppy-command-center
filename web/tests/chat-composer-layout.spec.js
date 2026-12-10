import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:8799';
async function setup(page){await page.goto('/');await page.getByLabel('Username',{exact:true}).fill('chris');await page.getByLabel('Password',{exact:true}).fill('browser-test-only');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.request.post('/api/__test/chat/reset',{headers:{origin}});await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();const input=page.getByRole('textbox',{name:'Message GUPPI'});await expect(input).toBeEnabled();return input;}
async function centers(page){return page.locator('.guppy-composer').evaluate(form=>{
 const input=form.querySelector('textarea'),attach=form.querySelector('.guppy-attach'),send=form.querySelector('.guppy-send'),status=form.nextElementSibling;
 const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2};};
 const a=rect(attach),s=rect(send),i=rect(input),f=rect(form),style=getComputedStyle(input),scale=i.h/input.offsetHeight,range=document.createRange();range.selectNodeContents(status);const text=range.getBoundingClientRect();
 return{a,s,i,f,resize:style.resize,rows:input.rows,lineCenter:i.y+(parseFloat(style.paddingTop)+parseFloat(style.lineHeight)/2)*scale,statusCenter:text.x+text.width/2};
});}
for(const width of [1360,390,320])for(const scale of [1,1.2])test(`composer controls and status are centered at ${width}px and text scale ${scale}`,async({page})=>{
 await page.setViewportSize({width,height:800});await page.addInitScript(scale=>{localStorage.setItem('cc-text-scale',String(scale));localStorage.setItem('cc-theme',scale>1?'dark':'light');},scale);const input=await setup(page);await page.getByText('Draft saved',{exact:true}).waitFor();const m=await centers(page);
 expect(Math.abs(m.a.h-m.s.h)).toBeLessThan(1);expect(Math.abs(m.a.cy-m.s.cy)).toBeLessThan(1);expect(Math.abs(m.i.cy-m.s.cy)).toBeLessThan(1);expect(Math.abs(m.lineCenter-m.s.cy)).toBeLessThan(1);expect(Math.abs(m.statusCenter-m.f.cx)).toBeLessThan(1);expect(m.rows).toBe(1);expect(m.resize).toBe('none');await expect(page.locator('.guppy-footer')).toHaveCount(0);
 await input.fill('First line');await input.press('Shift+Enter');await input.pressSequentially('Second line');expect(await input.inputValue()).toBe('First line\nSecond line');expect((await input.boundingBox()).height).toBeGreaterThan(m.i.h+5);await input.fill('');await expect.poll(async()=>(await input.boundingBox()).height).toBeCloseTo(m.i.h,0);
 await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await page.screenshot({path:process.env.TMPDIR+`/composer-centered-${width}-${scale}.png`});
});
test('long drafts grow only to their cap and remain usable in a short phone viewport',async({page})=>{
 await page.setViewportSize({width:390,height:480});const errors=[];page.on('pageerror',e=>errors.push(e.message));const input=await setup(page);await input.fill(Array.from({length:30},(_,i)=>'Long draft line '+i).join('\n'));
 const metrics=await input.evaluate(el=>({height:el.clientHeight,scrollHeight:el.scrollHeight,max:parseFloat(getComputedStyle(el).maxHeight),overflow:getComputedStyle(el).overflowY}));expect(metrics.height).toBeLessThanOrEqual(metrics.max+1);expect(metrics.scrollHeight).toBeGreaterThan(metrics.height);expect(metrics.overflow).toBe('auto');
 const send=await page.getByRole('button',{name:'Send',exact:true}).boundingBox();expect(send.y+send.height).toBeLessThanOrEqual(480);expect(await page.getByRole('button',{name:'Send',exact:true}).evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
test('Stop occupies the same centered control slot as Send',async({page})=>{
 await page.setViewportSize({width:390,height:600});const input=await setup(page);await input.fill('request-approval');await page.getByRole('button',{name:'Send',exact:true}).click();await expect(page.getByRole('region',{name:'Action approval',exact:true})).toBeVisible();const m=await centers(page);expect(Math.abs(m.a.h-m.s.h)).toBeLessThan(1);expect(Math.abs(m.a.cy-m.s.cy)).toBeLessThan(1);await expect(page.getByRole('button',{name:'Stop',exact:true})).toBeVisible();
});
