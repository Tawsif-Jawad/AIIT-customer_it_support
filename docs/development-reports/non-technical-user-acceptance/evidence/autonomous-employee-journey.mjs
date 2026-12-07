import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const {chromium,expect}=await import(pathToFileURL(process.cwd()+'/node_modules/@playwright/test/index.mjs'));
const {demoPassword}=await import(pathToFileURL(process.cwd()+'/scripts/synthetic/office.ts'));
const browser=await chromium.launch();
const base='http://127.0.0.1:13320', socc='http://127.0.0.1:17270';
try {
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(base+'/app');
 await page.locator('#enterprise-login-btn').click();
 await page.getByLabel('Fictional email').fill('employee1@example.test');
 await page.getByLabel('Demo password').fill(demoPassword);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.locator('#workspace-section')).toBeVisible();
 const preference=page.waitForResponse(r=>r.url().endsWith('/api/auth/language')&&r.request().method()==='POST');
 await page.locator('#lang-select').selectOption('en');
 assert.equal((await preference).status(),200);
 const operatorToken=readFileSync(process.argv[2]+'/operator-token','utf8').trim();
 const faultResponse=await fetch(socc+'/api/faults',{method:'POST',
   headers:{origin:socc,'x-socc-operator':'1','x-socc-operator-token':operatorToken,'content-type':'application/json'},
   body:JSON.stringify({key:'dns-fail',impact:'office'})});
 assert.equal(faultResponse.status,201);
 const fault=await faultResponse.json();
 const marker='[SOCC:'+fault.id+']';
 await expect.poll(async()=> {
   const response=await page.request.get(base+'/api/tickets?search='+encodeURIComponent(marker));
   return (await response.json()).items?.[0]?.status;
 },{timeout:12_000}).toBe('RESOLVED_PENDING_CONFIRMATION');
 await page.locator('#tab-btn-notifications').click();
 await expect(page.locator('#notifications-list')).toContainText('Your internet problem has been fixed');
 const notice=page.locator('#notifications-list article').filter({hasText:'Your internet problem has been fixed'}).first();
 await notice.getByRole('button',{name:'Open support request',exact:true}).click();
 await expect(page.getByTestId('detail-ticket-status')).toHaveText('RESOLVED_PENDING_CONFIRMATION');
 await expect(page.getByRole('button',{name:'No, I still need help',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Yes, it works now',exact:true}).click();
 await expect(page.getByTestId('detail-ticket-status')).toHaveText('CLOSED');
 console.log(JSON.stringify({enterpriseSyntheticSignIn:true,actualPreviewDns:true,requesterNoticeVisible:true,canReject:true,requesterConfirmedViaUI:true,finalStatus:'CLOSED'},null,2));
} finally { await browser.close(); }
