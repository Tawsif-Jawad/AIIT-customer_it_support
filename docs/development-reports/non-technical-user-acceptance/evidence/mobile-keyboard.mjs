import {pathToFileURL} from 'node:url';
const {chromium,expect}=await import(pathToFileURL(process.cwd()+'/node_modules/@playwright/test/index.mjs'));
const browser=await chromium.launch();
const results=[];
const base='http://127.0.0.1:14320';
try{
 for(const [width,height] of [[390,844],[768,1024],[1440,900]]){
  const page=await browser.newPage({viewport:{width,height}});
  await page.goto(base+'/app');
  await page.keyboard.press('Tab');
  await expect(page.locator('#skip-link-el')).toBeFocused();
  await page.locator('#login-email-input').fill('employee@example.test');
  await page.locator('#login-submit-btn').click();
  await expect(page.locator('#workspace-section')).toBeVisible();
  for(const [lang,text] of [['en','I cannot send emails.'],['bn','আমি ইমেইল পাঠাতে পারছি না।']]){
   await page.locator('#lang-select').selectOption(lang);
   if(await page.locator('#workspace-navigation').evaluate(el=>el.inert)) await page.locator('#app-menu').click();
   await page.locator('#tab-btn-dashboard').click();
   const draft=page.locator('#quick-help-input');
   await draft.fill(text);
   await draft.press('Tab');
   const review=page.locator('#quick-help-submit');
   await expect(review).toBeFocused();
   const minHeight=await review.evaluate(el=>el.getBoundingClientRect().height);
   await review.press('Enter');
   const field=page.locator('#ticket-service-osPlatform');
   await expect(field).toBeFocused();
   await expect(page.locator('#ticket-description')).toHaveValue(text);
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);
   expect(overflow).toBe(false);
   if(width===390) await page.screenshot({path:'docs/development-reports/non-technical-user-acceptance/screenshots/after-form-'+lang+'-390.png'});
   results.push({width,height,lang,formHorizontalOverflow:overflow,keyboardReview:true,firstRequiredFieldFocused:true,reviewButtonHeightPx:minHeight});
  }
  await page.close();
 }
 console.log(JSON.stringify(results,null,2));
}finally{await browser.close();}
