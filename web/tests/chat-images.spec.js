import {test,expect} from '@playwright/test';
const png='iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAALklEQVR4nO3NMQEAMAgAoLksVjKmHa3g5wMFiKx+F/7JKhaLxWKxWCwWi8XilQH+kAFirZ57xgAAAABJRU5ErkJggg==';
async function login(page){await page.goto('/');await page.getByLabel('Username',{exact:true}).fill('chris');await page.getByLabel('Password',{exact:true}).fill('browser-test-only');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.request.post('/api/__test/chat/reset',{headers:{origin:'http://127.0.0.1:8799'}});}
async function open(page){const input=page.getByRole('textbox',{name:'Message GUPPI'});if(!await input.isVisible())await page.getByRole('button',{name:'Open GUPPI chat',exact:true}).click();await expect(input).toBeEnabled();return input;}
async function paste(page,context){await context.grantPermissions(['clipboard-read','clipboard-write']);await page.evaluate(async data=>{const blob=await(await fetch('data:image/png;base64,'+data)).blob();await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);},png);const input=await open(page);await input.focus();await input.press('Control+V');}
const file=(name='next.png')=>({name,mimeType:'image/png',buffer:Buffer.from(png,'base64')});
for(const width of [1360,390,320])test(`real clipboard paste previews, saves, removes, and sends an image-only message at ${width}px`,async({page,context})=>{
 await page.setViewportSize({width,height:800});await login(page);await open(page);await paste(page,context);
 const draft=page.locator('.guppy-image-drafts img');await expect(draft).toHaveCount(1);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await expect.poll(()=>draft.evaluate(img=>img.naturalWidth)).toBe(40);
 expect(await page.evaluate(data=>JSON.stringify({...localStorage,...sessionStorage}).includes(data),png)).toBe(false);
 await page.getByRole('button',{name:'Close GUPPI chat',exact:true}).click();await open(page);await expect(draft).toHaveCount(1);await page.reload();await open(page);await expect(draft).toHaveCount(1);
 await page.getByRole('button',{name:/^Remove attached image:/}).click();await expect(draft).toHaveCount(0);await expect(page.getByRole('button',{name:'Send',exact:true})).toBeDisabled();
 await paste(page,context);await expect(draft).toHaveCount(1);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Send',exact:true}).click();
 await expect(page.locator('.guppy-transcript .guppy-mine img')).toHaveCount(1);await expect(draft).toHaveCount(0);await expect(page.getByRole('button',{name:'Stop',exact:true})).toHaveCount(0);await page.reload();await open(page);await expect(page.locator('.guppy-transcript .guppy-mine img')).toHaveCount(1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:process.env.TMPDIR+`/chat-image-${width}.png`});
});
test('failed image submission preserves the text and image draft after reload',async({page,context})=>{
 await login(page);const input=await open(page);await input.fill('Keep this caption');await paste(page,context);await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 await page.route('**/api/guppy/chat',r=>r.request().method()==='POST'?r.fulfill({status:503,json:{error:'Fixture send refused'}}):r.continue());await page.getByRole('button',{name:'Send',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Fixture send refused');await expect(input).toHaveValue('Keep this caption');await page.reload();await open(page);await expect(input).toHaveValue('Keep this caption');await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);
});
test('a new image and caption pasted during admission survive without keeping the sent image in the draft',async({page})=>{
 await login(page);const input=await open(page);await input.fill('First caption');await page.getByLabel('Choose chat images').setInputFiles(file('first.png'));await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);
 let release,started;const gate=new Promise(r=>release=r),admitting=new Promise(r=>started=r);await page.route('**/api/guppy/chat',async r=>{if(r.request().method()==='POST'){started();await gate;}await r.continue();});
 await page.getByRole('button',{name:'Send',exact:true}).click();await admitting;await input.fill('Next caption');await page.getByLabel('Choose chat images').setInputFiles(file());await expect(page.locator('.guppy-image-drafts img')).toHaveCount(2);release();
 await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);await expect(page.locator('.guppy-image-drafts img')).toHaveAttribute('alt','Attached image: next.png');await expect(input).toHaveValue('Next caption');await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await page.reload();await open(page);await expect(input).toHaveValue('Next caption');await expect(page.locator('.guppy-image-drafts img')).toHaveAttribute('alt','Attached image: next.png');
});
test('unsupported, corrupt, and excessive images are explicit and do not erase normal text',async({page,context})=>{
 await login(page);const input=await open(page);await context.grantPermissions(['clipboard-read','clipboard-write']);await page.evaluate(()=>navigator.clipboard.writeText('Ordinary pasted text'));await input.focus();await input.press('Control+V');await expect(input).toHaveValue('Ordinary pasted text');
 await page.getByLabel('Choose chat images').setInputFiles({name:'bad.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});await expect(page.getByRole('alert')).toContainText('Use PNG, JPEG, or WebP');await expect(page.locator('.guppy-image-drafts img')).toHaveCount(0);
 await page.getByLabel('Choose chat images').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('broken image')});await expect(page.getByRole('alert')).toContainText('could not be decoded');
 await page.getByLabel('Choose chat images').setInputFiles(Array.from({length:5},(_,i)=>file('image'+i+'.png')));await expect(page.getByRole('alert')).toContainText('at most four');await expect(input).toHaveValue('Ordinary pasted text');
});
test('a stale tab cannot replace another tab’s saved image draft',async({page,context})=>{
 await login(page);const input=await open(page);const other=await context.newPage();await other.goto('/');const second=await open(other);
 await page.getByLabel('Choose chat images').setInputFiles(file());await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await second.fill('Stale tab text');await expect(other.getByRole('alert')).toContainText('Another tab changed this draft');
 other.on('dialog',d=>d.accept());await other.getByRole('button',{name:'Load saved draft',exact:true}).click();await expect(other.locator('.guppy-image-drafts img')).toHaveCount(1);await expect(input).toHaveValue('');await other.close();
});

test('editing text during the pre-send save does not drop the image from the submitted turn',async({page})=>{
 await login(page);const input=await open(page);await page.getByLabel('Choose chat images').setInputFiles(file('first.png'));await expect(page.locator('.guppy-image-drafts img')).toHaveCount(1);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();
 let release,started,held=false;const gate=new Promise(r=>release=r),saving=new Promise(r=>started=r);await page.route('**/api/guppy/workspace',async r=>{if(r.request().method()==='PUT'&&!held){held=true;started();await gate;}await r.continue();});
 await input.fill('First caption');await page.getByRole('button',{name:'Send',exact:true}).click();await saving;await input.fill('Next caption');release();
 await expect(page.locator('.guppy-transcript .guppy-mine img')).toHaveCount(1);await expect(input).toHaveValue('Next caption');await expect(page.locator('.guppy-image-drafts img')).toHaveCount(0);await expect(page.getByText('Draft saved',{exact:true})).toBeVisible();await page.reload();await open(page);await expect(input).toHaveValue('Next caption');await expect(page.locator('.guppy-image-drafts img')).toHaveCount(0);
});
