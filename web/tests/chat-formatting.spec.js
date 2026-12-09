import { test, expect } from '@playwright/test';
async function login(page) {
 await page.goto('/'); await page.getByLabel('Username',{exact:true}).fill('chris'); await page.getByLabel('Password',{exact:true}).fill('browser-test-only'); await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.request.post('/api/__test/chat/reset',{headers:{origin:'http://127.0.0.1:8799'}});
}
const markdown = '# Formatted reply\n\n**Bold** and *italic* with ~~old text~~ and `inline code`.\n\n- First item\n- Second item\n\n1. First step\n2. Second step\n\n> A quotation\n\n```js\nconst answer = 42;\n```\n\n| Column | Value |\n| --- | --- |\n| Example | 42 |\n\n- [x] Finished\n- [ ] Pending\n\n[Example link](https://example.com)\n\nFirst line\nSecond line';
for (const width of [1360,390,320]) test(`safe Markdown and matching composer typography at ${width}px`, async({page})=>{
 await page.setViewportSize({width,height:850}); await login(page);
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages:[{id:'formatted-assistant',mine:false,text:markdown},{id:'formatted-user',mine:true,text:'**My emphasis** and `my code`'}]}});
 await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();
 const response=page.locator('[data-message-id="formatted-assistant"]'); await expect(response.getByRole('heading',{name:'Formatted reply'})).toBeVisible();
 await expect(response.locator('strong')).toHaveText('Bold'); await expect(response.locator('em')).toHaveText('italic'); await expect(response.locator('del')).toHaveText('old text');
 await expect(response.locator('ul > li').first()).toContainText('First item'); await expect(response.locator('ol > li')).toHaveCount(2); await expect(response.locator('blockquote')).toContainText('A quotation');
 await expect(response.locator('pre code')).toContainText('const answer = 42;'); await expect(response.locator('table th')).toHaveCount(2); await expect(response.locator('input[type="checkbox"]')).toHaveCount(2); await expect(response.locator('input[type="checkbox"]').first()).toBeDisabled();
 await expect(response.getByRole('link',{name:'Example link',exact:true})).toHaveAttribute('rel','noopener noreferrer'); await expect(response.locator('br')).toHaveCount(1);
 await expect(page.locator('[data-message-id="formatted-user"] strong')).toHaveText('My emphasis');
 const sizes=await page.evaluate(()=>{const message=getComputedStyle(document.querySelector('.guppy-message')),input=getComputedStyle(document.querySelector('#guppy-message'));return{message:message.fontSize,input:input.fontSize,messageFamily:message.fontFamily,inputFamily:input.fontFamily};});
 expect(sizes.input).toBe(sizes.message); expect(sizes.inputFamily).toBe(sizes.messageFamily); if(width<=820)expect(parseFloat(sizes.input)).toBeGreaterThanOrEqual(16);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:process.env.TMPDIR+`/chat-markdown-${width}.png`});
});
test('Markdown cannot execute raw HTML, unsafe links, or load remote tracking images',async({page})=>{
 await login(page); let remoteImages=0; page.on('request',r=>{if(r.url().includes('tracking.invalid'))remoteImages++;});
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages:[{id:'unsafe-markdown',mine:false,text:'<script>window.markdownXss=true</script>\n\n<img src=x onerror="window.markdownXss=true">\n\n[bad](javascript:alert(1)) [data](data:text/html,bad) [relative](/api/auth/logout)\n\n![Tracking image](https://tracking.invalid/pixel.gif)\n\n[Safe](https://example.com)'}]}});
 await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click(); const response=page.locator('[data-message-id="unsafe-markdown"]'); await expect(response.getByRole('link',{name:'Safe',exact:true})).toBeVisible();
 await expect(response.locator('script,img,iframe,object')).toHaveCount(0); await expect(response.locator('a')).toHaveCount(1); expect(await page.evaluate(()=>window.markdownXss)).toBeUndefined(); expect(remoteImages).toBe(0);
});
for(const width of [1360,390,320]) test(`Overview email actions have separation and wrap safely at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.route('**/api/email-review',r=>r.fulfill({json:{source:'test-fixture',reviewedAt:new Date().toISOString(),items:[{id:'queue:spacing',bucket:'read',title:'Spacing fixture email',reason:'Overview action spacing fixture',sources:[{url:'https://mail.google.com/mail/?authuser=test%40example.com#all/abc'}]}]}}));
 await login(page); const card=page.getByRole('region',{name:'Important email',exact:true}).locator('article').first();
 const controls=[card.getByRole('button',{name:'Ask GUPPI about this email',exact:true}),card.getByRole('button',{name:'Complete and archive: Spacing fixture email',exact:true}),card.getByRole('link',{name:'Open in Gmail'})];
 const boxes=[]; for(const control of controls){await control.scrollIntoViewIfNeeded();boxes.push(await control.boundingBox());}
 // Read all boxes together after scrolling the action group into view.
 const positions=await card.locator('.email-card-links').evaluate(el=>[...el.querySelectorAll('button,a')].map(node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};}));
 for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++){const a=positions[i],b=positions[j];const dx=Math.max(b.x-a.x-a.w,a.x-b.x-b.w),dy=Math.max(b.y-a.y-a.h,a.y-b.y-b.h);expect(Math.max(dx,dy)).toBeGreaterThanOrEqual(8);}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:process.env.TMPDIR+`/email-action-spacing-${width}.png`});
});
