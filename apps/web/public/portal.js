/* Progressive enhancements for the existing authenticated API-backed portal. */
let overviewSummary = null;
function renderOverview(summary) {
  overviewSummary = summary;
  const box=document.getElementById('overview-tickets');
  box.innerHTML=currentTickets.slice(0,5).map(t=>'<div class="activity-row"><div><strong>'+escapeHtml(t.ticketNumber)+'</strong><p style="margin-top:5px">'+escapeHtml(t.title)+'</p></div><span class="badge badge-status">'+escapeHtml(t.status.replaceAll('_',' '))+'</span></div>').join('')||'<div class="empty-state">A clear queue. Create a support request whenever you need help.</div>';
  const groups=Object.entries(summary.byStatus||{});
  document.getElementById('overview-distribution').innerHTML=groups.map(([status,count])=>'<div><div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:9px"><span>'+escapeHtml(status.replaceAll('_',' '))+'</span><strong>'+count+'</strong></div><meter style="width:100%;height:12px;accent-color:var(--violet)" min="0" max="'+Math.max(1,summary.totalAccessibleTickets)+'" value="'+count+'" aria-label="'+escapeHtml(status)+'">'+count+'</meter></div>').join('')||'<p class="empty-state">No authorized tickets yet.</p>';
}
function renderServiceFields(form) {
  const categoryId = document.getElementById(form + '-category').value;
  const category = catalogCategories.find(item => item.id === categoryId);
  const container = document.getElementById(form + '-service-fields');
  container.replaceChildren();

  for (const field of category?.formSchema || []) {
    const group = document.createElement('div');
    group.className = 'form-group';
    const label = document.createElement('label');
    const isSelect = field.type === 'boolean' || field.type === 'select';
    const input = document.createElement(isSelect ? 'select' : field.type === 'textarea' ? 'textarea' : 'input');
    input.id = form + '-service-' + field.key;
    input.dataset.fieldKey = field.key;
    input.dataset.fieldType = field.type;
    input.required = field.required;
    label.htmlFor = input.id;
    label.textContent = field.label + (field.required ? ' (required)' : '');
    if (isSelect) {
      input.add(new Option('Choose an option', ''));
      const options = field.type === 'boolean' ? [['Yes', 'true'], ['No', 'false']] : (field.options || []).map(value => [value, value]);
      for (const [text, value] of options) input.add(new Option(text, value));
    } else {
      input.maxLength = 5000;
      if (field.key === 'managerEmail') input.type = 'email';
      if (field.key === 'desiredEmailPrefix') input.pattern = '[A-Za-z0-9]+(?:[._+\\-][A-Za-z0-9]+)*';
      input.addEventListener('input', () => {
        input.setCustomValidity(field.required && input.value && !input.value.trim() ? 'Enter a value.' : '');
      });
    }
    group.append(label, input);
    container.append(group);
  }
}

function collectServiceFields(form) {
  const fields = document.getElementById(form + '-service-fields').querySelectorAll('[data-field-key]');
  return Object.fromEntries(Array.from(fields)
    .filter(input => input.value.trim() !== '')
    .map(input => [input.dataset.fieldKey, input.dataset.fieldType === 'boolean' ? input.value === 'true' : input.value.trim()]));
}

for (const form of ['ticket', 'assistant']) {
  document.getElementById(form + '-category').addEventListener('change', () => renderServiceFields(form));
}

function setupWorkspace(){
  document.getElementById('assistant-category').innerHTML=catalogCategories.map(c=>'<option value="'+escapeHtml(c.id)+'">'+escapeHtml(c.name)+'</option>').join('');
  renderServiceFields('ticket');
  renderServiceFields('assistant');
  const grid=document.getElementById('catalog-grid');
  grid.innerHTML=catalogCategories.map((c,i)=>'<article class="catalog-item"><div class="eyebrow">'+String(i+1).padStart(2,'0')+' / SERVICE</div><h3 style="margin-top:22px">'+escapeHtml(c.name)+'</h3><p>'+escapeHtml(c.description||'Submit a request for authorized IT assistance.')+'</p><p><span class="badge '+(c.aiEligible?'badge-status':'badge-it')+'">'+(c.aiEligible?'Knowledge-assisted triage':'IT / approval review')+'</span></p><button class="btn-secondary" data-service="'+escapeHtml(c.id)+'">Start a request ↗</button></article>').join('');
  grid.querySelectorAll('[data-service]').forEach(b=>b.onclick=()=>{document.getElementById('ticket-category').value=b.dataset.service;renderServiceFields('ticket');switchTab('create');document.getElementById('ticket-title').focus();});
}
function onWorkspaceTab(name){
  const titles={dashboard:'Overview',tickets:'Tickets & queue',create:'New support request',assistant:'AI Assistant',catalog:'Service catalog',assets:'Equipment & custody',kb:'Knowledge base',notifications:'Notifications',approvals:'Approval center',sla:'SLA & reporting',cto:'CTO escalations',audit:'Audit & monitoring'};
  document.getElementById('workspace-breadcrumb').textContent='Workspace / '+(titles[name]||name);
  if(name==='notifications')loadNotifications();
  if(name==='sla')loadSlaStatus();
}
async function loadNotifications(){
  const box=document.getElementById('notifications-list');box.innerHTML='<p class="loading-note">Loading your updates…</p>';
  try{const data=await apiFetch('/api/notifications');box.innerHTML=data.items.map(n=>'<article class="activity-row"><div><strong>'+escapeHtml(n.subject)+'</strong><p style="white-space:pre-wrap;font-size:12px;margin:10px 0">'+escapeHtml(n.body)+'</p><small>'+escapeHtml(new Date(n.createdAt).toLocaleString())+'</small></div><span class="badge badge-status">'+escapeHtml(n.status)+'</span></article>').join('')||'<div class="empty-state">You’re all caught up. New request updates will appear here.</div>';}catch(error){box.innerHTML='<div class="alert-error">'+escapeHtml(error.message)+' Use Refresh updates to retry.</div>';}
}
async function refreshAttachmentList(ticketId){
  const box=document.getElementById('attachment-list-'+ticketId);
  if(!box)return;
  try{
    const data=await apiFetch('/api/tickets/'+encodeURIComponent(ticketId)+'/attachments');
    box.innerHTML=data.items.map(item=>'<div class="activity-row"><div><strong>'+escapeHtml(item.fileName)+'</strong><p>'+escapeHtml(item.mimeType)+' · '+item.sizeBytes+' bytes</p></div></div>').join('')||'<p class="empty-state">No attachments.</p>';
  }catch(error){box.innerHTML='<div class="alert-error">'+escapeHtml(error.message)+'</div>';}
}
function renderTicketExtras(detail){
  const box=document.getElementById('ticket-detail-container');
  const run = detail.automationRun;
  if (run) {
    const diagnostics = document.createElement('section');
    const outlook = run.runbookId === 'synthetic.outlook.configuration.guidance';
    const mailbox = run.runbookId === 'synthetic.mailbox.provision';
    const unlock = run.runbookId === 'synthetic.ad.account.unlock';
    const printer = run.runbookId === 'synthetic.printer.queue.diagnostic';
    diagnostics.innerHTML = '<h3>' + (mailbox ? 'Fictional mailbox provisioning' : unlock ? 'Fictional account unlock' : outlook ? 'Synthetic Outlook guidance' : printer ? 'Synthetic printer diagnostic' : 'Synthetic network diagnostic') + '</h3><p role="status">' +
      escapeHtml(run.state.replaceAll('_', ' ')) + (run.outcome ? ' · ' + escapeHtml(run.outcome.replaceAll('_', ' ')) : '') +
      '</p><p>' + escapeHtml(run.guidance || ((unlock || mailbox) ? 'Waiting for IT approval and verified execution.' : outlook ? 'Waiting for approved guidance.' : 'The diagnostic is waiting for observations.')) + '</p>';
    const history = document.createElement('ul');
    for (const step of run.steps) {
      const item = document.createElement('li');
      const evidence = step.evidence;
      item.textContent = 'Attempt ' + step.number + ' · ' + (step.outcome || step.state).replaceAll('_', ' ') +
        (evidence?.kind === 'outlook-guidance'
          ? ' · Source ' + evidence.source.slug + ' v' + evidence.source.version
          : evidence?.verified ? (mailbox ? ' · Verified fictional mailbox ' + evidence.observed.address : ' · Fictional account verified unlocked')
          : evidence?.printerId ? ' · Printer ' + evidence.printer + ', queue ' + evidence.queue
          : evidence ? ' · Gateway ' + evidence.gateway + ', DNS ' + evidence.dns : '');
      history.append(item);
    }
    diagnostics.append(history);
    if (['AWAITING_APPROVAL', 'QUEUED', 'RUNNING', 'RETRY_PENDING', 'NEEDS_RECONCILIATION'].includes(run.state)) {
      const refresh = document.createElement('button');
      refresh.type = 'button'; refresh.className = 'btn-secondary'; refresh.textContent = outlook ? 'Refresh guidance' : 'Refresh diagnostic';
      refresh.onclick = () => inspectTicket(detail.ticket.id).catch(error => showFeedback(error.message, 'error'));
      diagnostics.append(refresh);
    }
    if ((unlock || mailbox) && currentUser.roleName === 'IT_ADMIN' && run.finishedAt &&
        ['NEEDS_RECONCILIATION', 'SUCCEEDED'].includes(run.state)) {
      const review = document.createElement('button');
      review.type = 'button'; review.className = 'btn-secondary'; review.textContent = 'Review reconciliation';
      const panel = document.createElement('div');
      review.onclick = async () => {
        try {
          const path = '/api/automation-runs/' + encodeURIComponent(run.id) + '/reconciliation';
          const evidence = await apiFetch(path);
          const source = document.createElement('pre');
          source.style.whiteSpace = 'pre-wrap';
          source.textContent = JSON.stringify(evidence, null, 2);
          panel.replaceChildren(source);
          if (evidence.disposition || evidence.approval.approverId === currentUser.id) return;
          const help = document.createElement('p');
          const signIn = document.createElement('a');
          signIn.href = '/api/auth/oidc/login';
          signIn.textContent = 'Sign in again';
          help.append('A fresh sign-in is required to record a disposition. ', signIn);
          panel.append(help);
          const form = document.createElement('form');
          form.innerHTML = '<label>Disposition <select required></select></label>' +
            '<label>Reason <textarea required minlength="15" maxlength="1000"></textarea></label>' +
            '<button type="submit" class="btn-secondary">Record disposition</button>';
          const decisions = run.state === 'SUCCEEDED'
            ? [['ACKNOWLEDGE_VERIFIED', 'Acknowledge verified outcome']]
            : [['CLOSE_UNRESOLVED', 'Close review as unresolved'], ['REFER_INVESTIGATION', 'Refer for investigation']];
          for (const [value, label] of decisions) form.querySelector('select').add(new Option(label, value));
          form.onsubmit = async event => {
            event.preventDefault();
            const submit = form.querySelector('button');
            submit.disabled = true;
            try {
              await apiFetch(path, { method: 'POST', body: JSON.stringify({
                decision: form.querySelector('select').value, reason: form.querySelector('textarea').value,
                expectedVersion: evidence.expectedVersion,
              }) });
              showFeedback('Reconciliation disposition recorded.');
              await review.onclick();
            } catch (error) { showFeedback(error.message, 'error'); }
            finally { submit.disabled = false; }
          };
          panel.append(form);
        } catch (error) { showFeedback(error.message, 'error'); }
      };
      diagnostics.append(review, panel);
    }
    box.append(diagnostics);
  }
  const extras=document.createElement('section');extras.style.marginTop='25px';
  const admin=['IT_ADMIN','CTO'].includes(currentUser.roleName);
  extras.innerHTML='<h3 style="font-size:16px;margin-bottom:15px">Conversation</h3><div>'+(detail.comments||[]).map(c=>'<div class="bubble" style="background:var(--paper);font-size:12px"><strong>'+escapeHtml(c.authorName)+(c.isInternal?' · INTERNAL NOTE':'')+'</strong><p style="white-space:pre-wrap">'+escapeHtml(c.body)+'</p><small class="muted">'+escapeHtml(new Date(c.createdAt).toLocaleString())+'</small></div>').join('')+'</div><form id="ticket-comment-form"><label for="ticket-comment">Add a comment</label><textarea id="ticket-comment" minlength="2" maxlength="2000" required placeholder="Share an update or ask a question…"></textarea>'+(admin?'<label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input id="comment-internal" type="checkbox" style="width:18px;min-height:18px">Internal note · IT and CTO only</label>':'')+'<button class="btn-secondary" type="submit" style="margin-top:12px">Send update ↗</button></form>'+(detail.approvals?.length?'<h3 style="font-size:16px;margin:25px 0 15px">Approval history</h3>'+detail.approvals.map(a=>'<p style="font-size:12px;margin:10px 0">'+escapeHtml(a.actionType)+' · <strong>'+escapeHtml(a.status)+'</strong></p>').join(''):'');
  box.append(extras);
  extras.querySelector('form').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await apiFetch('/api/tickets/'+encodeURIComponent(detail.ticket.id)+'/comments',{method:'POST',body:JSON.stringify({body:extras.querySelector('textarea').value,isInternal:extras.querySelector('#comment-internal')?.checked||false})});showFeedback('Your update was recorded.');await inspectTicket(detail.ticket.id);}catch(error){showFeedback(error.message,'error');}finally{button.disabled=false;}};
  const attachmentSection=document.createElement('section');
  attachmentSection.innerHTML='<h3 style="font-size:16px;margin:25px 0 15px">Attachments</h3><div id="attachment-list-'+escapeHtml(detail.ticket.id)+'"></div><form id="attachment-form-'+escapeHtml(detail.ticket.id)+'"><input type="file" accept=".txt,.pdf,.png,.jpg,.jpeg,.csv" required /><button class="btn-secondary" type="submit" style="margin-top:10px">Upload attachment</button></form>';
  extras.append(attachmentSection);
  const attachmentForm=attachmentSection.querySelector('form');
  attachmentForm.onsubmit=async event=>{
    event.preventDefault();
    const file=attachmentForm.querySelector('input[type=file]').files?.[0];
    if(!file)return;
    if(file.size>1024*1024){showFeedback('Attachment exceeds 1 MiB.','error');return;}
    const bytes=await file.arrayBuffer();
    const contentBase64=btoa(String.fromCharCode(...new Uint8Array(bytes)));
    try{
      await apiFetch('/api/tickets/'+encodeURIComponent(detail.ticket.id)+'/attachments',{method:'POST',body:JSON.stringify({fileName:file.name,mimeType:file.type||'application/octet-stream',contentBase64})});
      showFeedback('Attachment uploaded.');
      await refreshAttachmentList(detail.ticket.id);
    }catch(error){showFeedback(error.message,'error');}
  };
  refreshAttachmentList(detail.ticket.id);
}
document.getElementById('app-menu').onclick=()=>{const open=document.body.classList.toggle('nav-open');document.getElementById('app-menu').setAttribute('aria-expanded',String(open));};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('nav-open')){document.body.classList.remove('nav-open');document.getElementById('app-menu').setAttribute('aria-expanded','false');document.getElementById('app-menu').focus();syncNavigation();}});
document.getElementById('quick-create').onclick=()=>switchTab('create');
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>switchTab(b.dataset.go));
document.getElementById('refresh-notifications').onclick=loadNotifications;
const slaReviewButton=document.getElementById('sla-review-btn');
if(slaReviewButton)slaReviewButton.onclick=async()=>{
  try{
    const result=await apiFetch('/api/sla/review',{method:'POST',body:'{}'});
    showFeedback(`SLA review: ${result.reviewed} reviewed, ${result.escalated} escalated.`);
    await loadSlaStatus();
  }catch(error){showFeedback(error.message,'error');}
};
async function loadSlaStatus(){
  if(!document.getElementById('sla-status-container'))return;
  try{
    const [sla,report]=await Promise.all([apiFetch('/api/sla/status'),apiFetch('/api/reports/summary')]);
    document.getElementById('sla-status-container').innerHTML=sla.items.filter(item=>item.responseBreached||item.resolutionBreached).map(item=>'<div class="activity-row"><div><strong>'+escapeHtml(item.ticketNumber)+'</strong><p>'+escapeHtml(item.status)+'</p></div><span class="badge badge-cto">'+escapeHtml(item.resolutionBreached?'Resolution breach':'Response breach')+'</span></div>').join('')||'<p class="empty-state">No overdue tickets in your authorized scope.</p>';
    document.getElementById('reports-container').innerHTML='<h3>Authorized operational report</h3><div class="catalog-grid"><div><strong>Open tickets</strong><div class="metric-value">'+report.openTickets+'</div></div><div><strong>SLA breaches</strong><div class="metric-value">'+report.slaBreaches+'</div></div><div><strong>Pending approvals</strong><div class="metric-value">'+report.pendingApprovals+'</div></div><div><strong>Assets assigned</strong><div class="metric-value">'+report.assignedAssets+'</div></div></div>';
  }catch(error){showFeedback(error.message,'error');}
}
document.getElementById('previous-page').onclick=()=>{if(ticketPage>1){ticketPage--;refreshAllData().catch(e=>showFeedback(e.message,'error'));}};
document.getElementById('next-page').onclick=()=>{if(ticketPage<ticketPages){ticketPage++;refreshAllData().catch(e=>showFeedback(e.message,'error'));}};
document.getElementById('previous-page').setAttribute('aria-label','Previous ticket page');document.getElementById('next-page').setAttribute('aria-label','Next ticket page');
document.getElementById('assistant-form').onsubmit=async e=>{
  e.preventDefault();const input=document.getElementById('assistant-input'),button=e.target.querySelector('button'),messages=document.getElementById('assistant-messages');if(button.disabled||!e.currentTarget.reportValidity())return;button.disabled=true;button.textContent='Creating request…';
  const user=document.createElement('div');user.className='bubble user';user.innerHTML='<strong>YOU</strong><p>'+escapeHtml(input.value)+'</p>';messages.append(user);
  try{const result=await apiFetch('/api/tickets',{method:'POST',body:JSON.stringify({serviceCategoryId:document.getElementById('assistant-category').value,title:input.value.trim().slice(0,100),description:input.value.trim(),severity:'LOW',customFormPayload:collectServiceFields('assistant')})});const t=result.ticket;const answer=document.createElement('div');answer.className='bubble';answer.innerHTML='<strong>AIIT · MOCK AI RECOMMENDATION</strong><p>'+escapeHtml(t.aiSuggestedFix||t.escalationReason||'Your request has been recorded and routed to IT for review.')+'</p>';messages.append(answer);input.value='';renderServiceFields('assistant');selectedTicketId=t.id;document.getElementById('assistant-context').innerHTML='<p style="font-size:12px;margin-bottom:12px">'+escapeHtml(t.ticketNumber)+'</p><span class="badge badge-status">'+escapeHtml(t.status)+'</span><button class="btn-secondary" id="assistant-view-ticket" style="margin-top:20px">View request ↗</button>';document.getElementById('assistant-view-ticket').onclick=()=>{switchTab('tickets');inspectTicket(t.id).catch(e=>showFeedback(e.message,'error'));};await refreshAllData().catch(error=>showFeedback('Request saved. '+error.message,'error'));messages.scrollTop=messages.scrollHeight;}catch(error){const answer=document.createElement('div');answer.className='alert-error';answer.textContent=error.message+' Your text is preserved; try again.';messages.append(answer);}finally{button.disabled=false;button.textContent='Create request & ask ↗';}
};
const mobileNavigation=matchMedia('(max-width: 767px)');
function syncNavigation(){const isMobile=mobileNavigation.matches;const open=isMobile?document.body.classList.contains('nav-open'):!document.body.classList.contains('nav-collapsed');document.getElementById('workspace-navigation').inert=!open;document.getElementById('app-menu').setAttribute('aria-expanded',String(open));}
document.getElementById('app-menu').onclick=()=>{if(mobileNavigation.matches)document.body.classList.toggle('nav-open');else document.body.classList.toggle('nav-collapsed');syncNavigation();};
mobileNavigation.addEventListener('change',syncNavigation);syncNavigation();
const originalOnWorkspaceTab=onWorkspaceTab;
onWorkspaceTab=name=>{originalOnWorkspaceTab(name);syncNavigation();};
document.getElementById('kb-search').oninput=()=>loadKbTab().catch(error=>showFeedback(error.message,'error'));
function resetPrivateViews(){
  currentTickets=[];selectedTicketId=null;ticketPage=1;overviewSummary=null;
  for(const id of ['global-feedback','ticket-list-container','ticket-detail-container','overview-tickets','overview-distribution','metrics-container','notifications-list','assets-container','kb-container','approvals-container','cto-escalation-container','audit-logs-container','connector-health-box','assistant-context','ticket-service-fields','assistant-service-fields'])document.getElementById(id).replaceChildren();
  document.getElementById('assistant-messages').innerHTML='<div class="bubble"><strong>AIIT · MOCK AI</strong><p>Describe your issue to create a support request and get knowledge-assisted recommendations.</p></div>';
  document.getElementById('assistant-input').value='';document.getElementById('approval-reason').value='';document.getElementById('ticket-title').value='';document.getElementById('ticket-description').value='';
  document.getElementById('app-menu').setAttribute('aria-expanded','false');
  syncNavigation();
}
