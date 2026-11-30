import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const port=Number(process.env.SOCC_AIIT_PORT);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const base='http://127.0.0.1:'+port;
const workstation=process.env.SOCC_DIAGNOSTIC_WORKSTATION==='1';
const browser=await chromium.launch();
const login=async email=>{
  const page=await browser.newPage();
  await page.goto(base+'/app');
  await page.locator('#enterprise-login-btn').click();
  await page.fill('input[name="email"]',email);
  await page.fill('input[name="password"]','fictional-office-demo');
  await Promise.all([page.waitForURL(base+'/app'),page.click('button:has-text("Sign in")')]);
  await page.locator('#workspace-section').waitFor();
  return page;
};
try {
  const employee=await login(workstation?'employee1@example.test':'employee3@example.test');
  const staff=await login('it1@example.test');
  const started=performance.now();
  const {ticket}=await employee.evaluate(workstation=>apiFetch('/api/tickets',{method:'POST',body:JSON.stringify(workstation ? {
    title:'Check my workstation',description:'The workstation has been running slowly today',
    serviceCategoryId:'cat-socc-endpoint-health',customFormPayload:{problemType:'Slow or unresponsive'},
  } : {
    title:'Office web pages need checking',description:'Office web pages were slow earlier today',
    serviceCategoryId:'cat-internet-conn',customFormPayload:{connectionType:'Wired Ethernet',floorLocation:'Office'},
  })}),workstation);
  const intakeMs=Math.round(performance.now()-started);
  assert.match(ticket.aiSuggestedFix,/will run the checks/);
  const detail=page=>page.evaluate(id=>apiFetch('/api/tickets/'+id),ticket.id);
  let result;
  for (let retry=0;retry<30;retry++){
    result=(await detail(staff)).events.find(event=>event.eventType==='SOCC_OFFICE_DIAGNOSTICS');
    if(result) break;
    await delay(500);
  }
  assert.equal(result?.metadata.state,'measured');
  assert.equal(result.metadata.operation,workstation?'workstation-status':'network-probe');
  if (workstation) assert.equal(result.metadata.deviceId,'workstation-001');
  else assert.equal(result.metadata.evidence.dns,true);
  const userDetail=await detail(employee);
  assert.equal(userDetail.ticket.status,'ASSIGNED_TO_IT');
  assert.match(userDetail.ticket.aiSuggestedFix,/sent the diagnostic results/);
  assert.deepEqual(userDetail.events.find(event=>event.id===result.id).metadata,{});
  console.log(JSON.stringify({intakeMs,readbackMs:Math.round(performance.now()-started),
    state:result.metadata.state,evidence:result.metadata.evidence,rawEvidenceHidden:true,
    ticketStatus:userDetail.ticket.status,workerEvidenceCount:userDetail.events.filter(event=>event.eventType==='SOCC_OFFICE_DIAGNOSTICS').length}));
} finally { await browser.close(); }
