import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
const {chromium}=await import(pathToFileURL(process.cwd()+'/node_modules/@playwright/test/index.mjs'));
const base='http://127.0.0.1:14173';
const folder=process.argv[2];
const browser=await chromium.launch();
const results=[];
const viewports=[{width:390,height:844},{width:768,height:1024},{width:1440,height:900}];
async function check(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
}
try {
 for (const view of viewports) {
  const page=await browser.newPage({viewport:view});
  await page.goto(base);
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.className),'skip-link');
  assert.equal(await page.locator('.skip-link').evaluate(el=>el.matches(':focus-visible')),true);
  await check(page);
  if(await page.locator('.menu-toggle').isVisible()) await page.locator('.menu-toggle').click();
  await page.getByRole('link',{name:'বাংলা',exact:true}).click();
  await page.waitForURL('**/?lang=bn');
  assert.equal(await page.locator('html').getAttribute('lang'),'bn');
  await page.locator('[data-demo="1"]').click();
  assert.match(await page.locator('#demo-label').textContent(),/পরামর্শ/);
  await page.locator('#preview-employee').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#preview-it').getAttribute('aria-selected'),'true');
  assert.match(await page.locator('#portal-title').textContent(),/অনুরোধ/);
  await check(page);
  if(view.width!==768) {
   await page.evaluate(()=>scrollTo(0,0));
   await page.screenshot({path:folder+'/landing-bangla-'+view.width+'.png',animations:'disabled'});
  }
  await page.goto(base+'/app');
  await page.waitForFunction(()=>document.documentElement.lang==='bn');
  await page.goto(base);
  await page.waitForURL('**/?lang=bn');
  await page.close();
  results.push({role:'public',width:view.width,languages:['en','bn'],keyboard:true});
 }
 for(const [role,email] of Object.entries({employee:'employee@example.test',customer:'customer@example.test',it:'it@example.test',cto:'cto@example.test'})){
  for(const view of viewports) {
   const page=await browser.newPage({viewport:view});
   page.on('pageerror', error => console.error(role,view.width,error.message));
   await page.goto(base+'/app');
   await page.locator('#login-submit-btn').waitFor({state:'visible'});
   await page.locator('#login-identity-select option').nth(1).waitFor({state:'attached'});
   await page.locator('#login-email-input').fill(email);
   const login=page.waitForResponse(response=>response.url().endsWith('/api/auth/login'));
   await page.locator('#login-submit-btn').click();
   assert.equal((await login).status(),200);
   await page.locator('#workspace-section').waitFor({state:'visible'});
   await check(page);
   await page.locator('#lang-select').selectOption('bn');
   await page.waitForFunction(()=>document.documentElement.lang==='bn');
   await check(page);
   if(view.width===390 && await page.locator('#app-menu').isVisible()){
    await page.locator('#app-menu').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#app-menu').getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('#app-menu').evaluate(el=>el===document.activeElement),true);
   }
   if(view.width===390 && role==='employee'){
    if(await page.locator('#app-menu').isVisible()) await page.locator('#app-menu').click();
    await page.locator('#tab-btn-kb').click();
    await page.locator('#kb-container').getByRole('heading',{name:/মেইলের জন্য Outlook/}).waitFor();
    await page.locator('#kb-search').fill('সরঞ্জাম');
    await page.locator('#kb-container').getByRole('heading',{name:/সরঞ্জাম গ্রহণ/}).waitFor();
    await page.locator('#kb-search').fill('');
    await page.locator('#lang-select').selectOption('en');
    await page.locator('#kb-container').getByRole('heading',{name:/Configuring Microsoft Outlook/}).waitFor();
    await page.locator('#lang-select').selectOption('bn');
    await page.locator('#kb-container').getByRole('heading',{name:/মেইলের জন্য Outlook/}).waitFor();
   }
   if(view.width===390 || ((role==='cto'||role==='employee')&&view.width!==390)){
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:folder+'/'+role+'-bangla-'+view.width+'.png',animations:'disabled'});
   }
   results.push({role,width:view.width,languages:['en','bn'],mobileMenu:view.width===390});
   await page.close();
  }
 }
 fs.writeFileSync(folder+'/responsive.json',JSON.stringify(results,null,2)+'\n');
 console.log(results.length+' role/viewport combinations passed');
} finally { await browser.close(); }
