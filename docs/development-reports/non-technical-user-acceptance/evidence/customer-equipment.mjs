import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {chromium,expect}=await import(pathToFileURL(process.cwd()+'/node_modules/@playwright/test/index.mjs'));
const base='http://127.0.0.1:14320';
const browser=await chromium.launch();
const screenshots='docs/development-reports/non-technical-user-acceptance/screenshots';
async function login(email) {
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(base+'/app');
 await page.locator('#login-email-input').fill(email);
 await page.locator('#login-submit-btn').click();
 await expect(page.locator('#workspace-section')).toBeVisible();
 return page;
}
async function submit(page) {
 const saved=page.waitForResponse(r=>r.url().endsWith('/api/tickets')&&r.request().method()==='POST');
 await page.locator('#submit-ticket-btn').click();
 assert.equal((await saved).status(),201);
 await expect(page.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
}
try{
 const customer=await login('customer@example.test');
 await expect(customer.locator('[data-shortcut="request-equipment"]')).toHaveCount(0);
 await customer.locator('#tab-btn-assets').click();
 await expect(customer.locator('#assets-container')).toContainText('This account has no office equipment');
 await customer.locator('#lang-select').selectOption('bn');
 await customer.locator('#tab-btn-assets').click();
 await expect(customer.locator('#assets-container')).toContainText('গ্রাহকের অ্যাকাউন্টে');
 await customer.screenshot({path:screenshots+'/after-customer-bangla.png'});
 await customer.locator('#tab-btn-dashboard').click();
 await customer.locator('#quick-help-input').fill('আমার কম্পিউটার অনেক ধীরে চলছে।');
 await customer.locator('#quick-help-submit').click();
 await submit(customer);
 await expect(customer.locator('#ticket-detail-container')).toContainText('আমার কম্পিউটার অনেক ধীরে চলছে।');
 await customer.close();

 const employee=await login('employee@example.test');
 await employee.locator('#tab-btn-assets').click();
 await expect(employee.locator('#assets-container')).toContainText('Monitor');
 await expect(employee.locator('.btn-ack-asset')).toHaveCount(1);
 const acknowledgment=employee.waitForResponse(r=>r.url().endsWith('/acknowledge')&&r.request().method()==='POST');
 await employee.locator('.btn-ack-asset').click();
 assert.equal((await acknowledgment).status(),200);
 await expect(employee.locator('.btn-ack-asset')).toHaveCount(0);
 for(const action of ['req-new-equip','ret-equip','dmg-equip']){
  await employee.locator('#tab-btn-assets').click();
  await employee.locator('#btn-'+action).click();
  if(action!=='dmg-equip') await employee.locator('#ticket-service-equipmentType').selectOption('Monitor');
  await employee.locator('#ticket-description').fill('Please help me with my office monitor.');
  await submit(employee);
 }
 await employee.locator('#tab-btn-assets').click();
 await expect(employee.locator('#assets-container')).toContainText('Monitor');
 await employee.screenshot({path:screenshots+'/after-employee-equipment.png'});
 console.log(JSON.stringify({customerBanglaRequest:true,customerNoEquipment:true,employeeViewsAssigned:true,employeeReceiptRecorded:true,newEquipmentRequest:true,returnRequest:true,damageRequest:true,physicalHandoverOrReturnPerformed:false},null,2));
}finally{await browser.close();}
