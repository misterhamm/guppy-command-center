import { test, expect } from '@playwright/test';
for(const width of [1360,390])test(`explicit bullets remain visible without native markers at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:950});await page.goto('/');await page.getByLabel('Username',{exact:true}).fill('chris');await page.getByLabel('Password',{exact:true}).fill('browser-test-only');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 const text='- **Markdown works** with a wrapped description that carries onto another line in a narrow chat window.\n- **Matching fonts** for input and replies.\n  - Nested bullet\n- **Separated actions** on Overview.\n\n1. Numbered item\n2. Another numbered item\n\n- [x] Finished task\n- Ordinary item next to a task';
 await page.request.post('/api/__test/chat/seed',{headers:{origin:'http://127.0.0.1:8799'},data:{messages:[{id:'marker-regression',mine:false,text}]}});
 await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();const response=page.locator('[data-message-id="marker-regression"]');await expect(response.locator('ul')).toHaveCount(3);
 // Simulate missing native markers, without assuming this is the user's Edge trigger.
 await page.addStyleTag({content:'.guppy-markdown ul{list-style-type:none!important}'});
 const markers=await response.locator('ul > li:not(.task-list-item)').evaluateAll(nodes=>nodes.map(n=>{const s=getComputedStyle(n,'::before');return{content:s.content,color:s.color,display:s.display};}));
 expect(markers.length).toBeGreaterThan(3);for(const marker of markers){expect(marker.content).toContain('•');expect(marker.display).not.toBe('none');expect(marker.color).not.toBe('rgba(0, 0, 0, 0)');}
 await expect(response.locator('ul[role="list"]')).toHaveCount(3);
 expect(await response.locator('.task-list-item').evaluate(n=>getComputedStyle(n,'::before').content)).toBe('none');
 expect(await response.locator('ol').evaluate(n=>getComputedStyle(n).listStyleType)).toBe('decimal');
 await response.evaluate(el=>el.scrollIntoView({block:'center'}));await page.screenshot({path:process.env.TMPDIR+`/explicit-list-markers-${width}.png`});
});
