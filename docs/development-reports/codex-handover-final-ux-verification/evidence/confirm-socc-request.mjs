import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
const root=process.cwd();
const {chromium}=await import(pathToFileURL(root+'/node_modules/@playwright/test/index.mjs'));
const {demoPassword}=await import(pathToFileURL(root+'/scripts/synthetic/office.ts'));
const dir=process.argv[2];
const {row}=JSON.parse(readFileSync(dir+'/scenario-result.json','utf8'));
const base='http://127.0.0.1:13120';
const browser=await chromium.launch();
async function signIn(email,role) {
 const page=await browser.newPage();
 await page.goto(base+'/app');
 await page.locator('#enterprise-login-btn').click();
 await page.getByLabel('Fictional email').fill(email);
 await page.getByLabel('Demo password').fill(demoPassword);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.waitForURL(base+'/app');
 const profile=await (await page.request.get(base+'/api/auth/me')).json();
 assert.equal(profile.user.roleName,role);
 return {page,csrf:profile.csrfToken};
}
const transition=async ({page,csrf},status,notes)=>{
 const response=await page.request.post(base+'/api/tickets/'+row.ticketId+'/transition',{headers:{Origin:base,'x-csrf-token':csrf},data:{status,notes}});
 assert.equal(response.status(),200,JSON.stringify(await response.json()));
 return (await response.json()).ticket;
};
try {
 const it=await signIn('it1@example.test','IT_ADMIN');
 const employee=await signIn('employee1@example.test','EMPLOYEE');
 const initial=await (await it.page.request.get(base+'/api/tickets/'+row.ticketId)).json();
 assert.equal(initial.ticket.status,'ASSIGNED_TO_IT');
 assert.equal((await transition(it,'IN_PROGRESS','IT Support checked the synthetic office DNS repair.')).status,'IN_PROGRESS');
 const note='The office test website is working again after the DNS repair. Please try it and confirm.';
 assert.equal((await transition(it,'RESOLVED_PENDING_CONFIRMATION',note)).status,'RESOLVED_PENDING_CONFIRMATION');
 const inbox=async()=> (await (await employee.page.request.get(base+'/api/notifications')).json()).items;
 const notifications=await inbox();
 assert.ok(notifications.some(n=>n.ticketId===row.ticketId&&n.subject.includes('marked as solved')&&n.body.includes(note)));
 assert.equal((await transition(employee,'CLOSED','I confirmed that the office test website opens.')).status,'CLOSED');
 const closed=await (await employee.page.request.get(base+'/api/tickets/'+row.ticketId)).json();
 assert.equal(closed.ticket.status,'CLOSED');
 assert.ok((await inbox()).some(n=>n.ticketId===row.ticketId&&n.subject.includes('request is complete')));
 console.log(JSON.stringify({initialStatus:initial.ticket.status,itStatus:'RESOLVED_PENDING_CONFIRMATION',employeeStatus:closed.ticket.status,employeeResolutionNotification:true,employeeClosureNotification:true},null,2));
} finally {await browser.close();}
