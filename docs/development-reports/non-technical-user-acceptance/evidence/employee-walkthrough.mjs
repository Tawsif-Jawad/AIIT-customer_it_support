import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {chromium,expect}=await import(pathToFileURL(process.cwd()+'/node_modules/@playwright/test/index.mjs'));
const {demoPassword}=await import(pathToFileURL(process.cwd()+'/scripts/synthetic/office.ts'));
const [phase='after',base='http://127.0.0.1:13220']=process.argv.slice(2);
const folder='docs/development-reports/non-technical-user-acceptance';
const cases=[
 'My internet is not working.','I cannot connect to Wi-Fi.','I cannot send emails.','My Outlook is not opening.',
 'My computer is very slow.','I cannot print my document.','I forgot my password.','I cannot log in to my office account.',
 'I need Microsoft Excel.','I need a new keyboard.','I want to return my laptop.','Something is wrong with my computer.',
 'My screen suddenly went black.', "I don’t know what happened.",'Please help me.',
 'আমার ইন্টারনেট কাজ করছে না।','আমার কম্পিউটার অনেক ধীরে চলছে।','আমি ইমেইল পাঠাতে পারছি না।',
 'আমার প্রিন্টার কাজ করছে না।','আমি পাসওয়ার্ড ভুলে গেছি।','আমার Outlook open হচ্ছে না।','আমার laptop অনেক slow.','আমার একটা নতুন keyboard দরকার।',
];
const followups=["I don't understand.","Where do I click?","I don't know how to do that.","It still doesn't work.","I already tried that.","Please do it for me.","I need help from a real person.","This is urgent.","I cannot do my work.","আমি বুঝতে পারছি না।","এখনও কাজ করছে না।"];
const browser=await chromium.launch();
const results=[];
const shot=(page,name)=>page.screenshot({path:folder+'/screenshots/'+phase+'-'+name+'.png',animations:'disabled'});
async function signIn(page,email) {
 await page.goto(base+'/app');
 await shot(page,'sign-in');
 if(await page.locator('#enterprise-login-btn').isVisible()){
  await page.locator('#enterprise-login-btn').click();
  await page.getByLabel('Fictional email').fill(email);
  await page.getByLabel('Demo password').fill(demoPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
 } else {
  await page.locator('#login-email-input').fill(email);
  await page.locator('#login-submit-btn').click();
 }
 await expect(page.locator('#workspace-section')).toBeVisible();
}
async function tab(page,id){
 if ((await page.locator('#tab-btn-'+id).isVisible())===false) await page.locator('#app-menu').click();
 await page.locator('#tab-btn-'+id).click();
}
try {
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(base);
 await shot(page,'landing');
 if(!base.endsWith('14320')){
   await page.goto(base+'/app');
   await expect(page.locator('#enterprise-login-btn')).toBeVisible();
 }
 await signIn(page,!base.endsWith('14320')?'employee1@example.test':'employee@example.test');
 await shot(page,'employee-home');
 for(const [index,text] of cases.entries()){
  const row={text,questions:0,steps:3};
  try{
   await tab(page,'dashboard');
   const lang=/[\u0980-\u09ff]/.test(text)?'bn':'en';
   if(await page.locator('#lang-select').inputValue()!==lang) await page.locator('#lang-select').selectOption(lang);
   await page.locator('#quick-help-input').fill(text);
   await page.locator('#quick-help-submit').click();
   await expect(page.locator('#tab-create')).toBeVisible({timeout:3000});
   row.category=await page.locator('#ticket-category').inputValue();
   row.description=await page.locator('#ticket-description').inputValue();
   row.required=await page.locator('#ticket-service-fields :is(input,select,textarea)[required]').evaluateAll(fields=>fields.map(field=>({id:field.id,value:field.value})));
   row.fields=await page.locator('#ticket-service-fields :is(input,select,textarea)').evaluateAll(fields=>fields.map(field=>({id:field.id,value:field.value})));
   if(index===9||index===20) await shot(page,'request-'+index);
   if(phase==='before') continue;
   const missing=row.required.filter(field=>!field.value);
   row.questions=missing.length;
   for(const field of missing){
    const input=page.locator('#'+field.id);
    const tag=await input.evaluate(el=>el.tagName);
    if(tag==='SELECT'){const options=await input.locator('option').evaluateAll(els=>els.map(o=>o.value).filter(Boolean));await input.selectOption(options.includes('macOS')?'macOS':options[0]);}
    else await input.fill('My office desk');
    row.steps++;
   }
   const response=page.waitForResponse(r=>r.url().endsWith('/api/tickets')&&r.request().method()==='POST',{timeout:5000});
   await page.locator('#submit-ticket-btn').click();
   const res=await response;
   row.http=res.status();
   const body=await res.json();
   row.status=body.ticket?.status;
   row.answer=body.ticket?.aiSuggestedFix ?? body.error?.message;
   row.complete=res.ok();
   if(res.ok()) {
     const detail=page.locator('#ticket-detail-container');
     await expect(detail).toContainText(body.ticket.ticketNumber);
     const name=phase+'-case-'+String(index+1).padStart(2,'0')+'.png';
     await detail.screenshot({path:folder+'/screenshots/'+name,animations:'disabled'});
     row.screenshot=name;
   }
  }catch(error){row.error=String(error).split('\n')[0];row.complete=false;}
  finally{results.push(row);}
 }
 await tab(page,'assistant');
 const responses=[];
 await page.locator('#lang-select').selectOption('en');
 if(phase==='after'){
  await page.locator('#assistant-category').selectOption('cat-hardware-incident');
  await page.locator('#assistant-service-impactedSystems').fill('My office computer');
  await page.locator('#assistant-service-sbuWideImpact').selectOption('false');
  await page.locator('#assistant-input').fill('My computer keeps freezing while I work.');
  await page.locator('#assistant-submit-btn').click();
  await expect(page.locator('#assistant-view-ticket')).toBeVisible();
 }

 for (const text of followups){
  const row={text};
  try {
   const lang=/[\u0980-\u09ff]/.test(text)?'bn':'en';
   if(await page.locator('#lang-select').inputValue()!==lang) await page.locator('#lang-select').selectOption(lang);
   await page.locator('#assistant-input').fill(text);
   const count=await page.locator('#assistant-messages .bubble:not(.user), #assistant-messages .alert-error').count();
   let requests=0;
   const observe=request=>{if(request.method()==='POST'&&request.url().endsWith('/api/tickets'))requests++;};
   page.on('request',observe);
   await page.locator('#assistant-form button[type="submit"]').click();
   await expect.poll(()=>page.locator('#assistant-messages .bubble:not(.user), #assistant-messages .alert-error').count(),{timeout:2500}).toBeGreaterThan(count);
   row.reply=await page.locator('#assistant-messages .bubble:not(.user), #assistant-messages .alert-error').last().innerText();
   row.newRequests=requests;
   row.existingRequestLink=await page.locator('#assistant-messages .bubble:not(.user)').last().getByRole('button').count()===1;
   page.off('request',observe);
  } catch(error){row.error=String(error).split('\n')[0];}
  responses.push(row);
 }
 await shot(page,'assistant');
 const viewports=[];
 for(const [width,height] of [[390,844],[768,1024],[1440,900]]){
  await page.setViewportSize({width,height});
  for(const lang of ['en','bn']){
   await page.locator('#lang-select').selectOption(lang);
   await expect(page.locator('html')).toHaveAttribute('lang',lang);
   await tab(page,'dashboard').catch(async()=>{await page.locator('#app-menu').click();await tab(page,'dashboard');});
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
   const visible=await page.locator('#quick-help-submit').isVisible();
   if(width!==1440) await shot(page,lang+'-'+width);
   viewports.push({width,height,lang,overflow,visible});
  }
 }
 fs.writeFileSync(folder+'/evidence/'+phase+'.json',JSON.stringify({base,results,responses,viewports},null,2)+'\n');
 assert.equal(results.length,23);
} finally {await browser.close();}
